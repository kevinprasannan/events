using Microsoft.AspNetCore.DataProtection;
using System.Text;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false); // no "Server: Kestrel" (VAPT)
var config = builder.Configuration;

// ---------- Database: SQLite for local development; PostgreSQL or SQL Server for production ----------
var provider = config["Database:Provider"] ?? "Sqlite";
var connectionString = config.GetConnectionString("Default") ?? "Data Source=marketplace4travel.db";
var postgres = provider.Equals("Postgres", StringComparison.OrdinalIgnoreCase) || provider.Equals("PostgreSQL", StringComparison.OrdinalIgnoreCase);
// The app stores plain UTC DateTimes (as on SQLite/SQL Server): keep them as "timestamp without time zone" on PostgreSQL.
if (postgres) AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);
builder.Services.AddHttpContextAccessor();
builder.Services.AddSingleton<AuditInterceptor>();
builder.Services.AddSingleton<FareBucketSync>();
builder.Services.AddSingleton<DbTimingInterceptor>();
// More than one server, spread by code (docs/load-balancer-plan.md): off unless Cluster:Enabled=true.
Cluster.Configure(config);
builder.Services.AddSingleton<ClusterSettingsInterceptor>();
builder.Services.AddSingleton<WebhookInterceptor>(); // API booking callbacks: queued when a booking made through an API key changes
builder.Services.AddDbContext<AppDbContext>((sp, o) =>
{
    o.AddInterceptors(sp.GetRequiredService<FareBucketSync>(), sp.GetRequiredService<AuditInterceptor>(), sp.GetRequiredService<ClusterSettingsInterceptor>(), sp.GetRequiredService<WebhookInterceptor>(), sp.GetRequiredService<DbTimingInterceptor>());
    if (postgres) o.UseNpgsql(connectionString);
    else if (provider.Equals("SqlServer", StringComparison.OrdinalIgnoreCase)) o.UseSqlServer(connectionString);
    else o.UseSqlite(connectionString);
});

// ---------- Behind Nginx / a reverse proxy: use the visitor's real IP and https scheme ----------
builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor | Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto;
    // Only the proxy on this server (loopback) is trusted, which is the default. Add others in Proxy:KnownProxies.
    foreach (var ip in config.GetSection("Proxy:KnownProxies").Get<string[]>() ?? [])
        if (System.Net.IPAddress.TryParse(ip, out var addr)) o.KnownProxies.Add(addr);
});

// ---------- Auth ----------
builder.Services.Configure<JwtOptions>(config.GetSection("Jwt"));
builder.Services.Configure<OtpOptions>(config.GetSection("Otp"));
var jwt = config.GetSection("Jwt").Get<JwtOptions>() ?? new JwtOptions();
if (string.IsNullOrWhiteSpace(jwt.Key) || jwt.Key.Length < 32)
    throw new InvalidOperationException("Jwt:Key must be set to a secret of at least 32 characters.");

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true,
        ValidIssuer = jwt.Issuer,
        ValidateAudience = true,
        ValidAudience = jwt.Audience,
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.Key)),
        ClockSkew = TimeSpan.FromMinutes(1),
        NameClaimType = System.Security.Claims.ClaimTypes.Name,
        RoleClaimType = System.Security.Claims.ClaimTypes.Role
    };
    // Re-check the account on every request (suspended, password changed, role changed => session ends).
    o.Events = new JwtBearerEvents
    {
        OnTokenValidated = async ctx =>
        {
            var problem = await SessionCheck.ProblemAsync(ctx.Principal!, ctx.HttpContext.RequestServices.GetRequiredService<AppDbContext>(),
                ctx.HttpContext.RequestServices.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>());
            if (problem != null) ctx.Fail(problem);
        },
    };
});
builder.Services.AddMemoryCache();
// Portal customers (sub-agents on an agent's own portal) get tokens for a separate audience,
// so they can never call agent endpoints, and agent tokens can't call portal-customer endpoints.
builder.Services.AddAuthentication().AddJwtBearer("Portal", o =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = true, ValidIssuer = jwt.Issuer,
        ValidateAudience = true, ValidAudience = jwt.Audience + "-portal",
        ValidateIssuerSigningKey = true, IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.Key)),
        ClockSkew = TimeSpan.FromMinutes(1),
    };
});
builder.Services.AddAuthorization();

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
    // Google place suggestions (anyone; each call costs MP4 a Google request): per IP, 60 a minute (27 Nov 2026).
    o.AddPolicy("places", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));
    // API keys (v1 and v2): per authenticated key; a missing, unknown or random key counts against the caller's IP (26 Nov 2026).
    o.AddPolicy("partner", ctx => RateLimitPartition.GetFixedWindowLimiter(ApiKeyLimits.Partition(ctx),
        _ => new FixedWindowRateLimiterOptions { PermitLimit = ApiKeyLimits.PerMinute, Window = TimeSpan.FromMinutes(1) }));
    // 429: JSON {message} and Retry-After (seconds).
    o.OnRejected = async (ctx, ct) =>
    {
        var wait = ctx.Lease.TryGetMetadata(MetadataName.RetryAfter, out var ra) ? (int)Math.Ceiling(ra.TotalSeconds) : 60;
        ctx.HttpContext.Response.Headers.RetryAfter = Math.Max(1, wait).ToString(System.Globalization.CultureInfo.InvariantCulture);
        await ctx.HttpContext.Response.WriteAsJsonAsync(new { message = $"Too many requests. Please wait {Math.Max(1, wait)} second(s) and try again." }, ct);
    };
});

builder.Services.AddScoped<TokenService>();
builder.Services.AddScoped<OtpService>();
builder.Services.AddScoped<MarketService>();
builder.Services.AddScoped<StockInsights>();
builder.Services.Configure<PriceCompareOptions>(builder.Configuration.GetSection("PriceCompare"));
// Encryption keys for saved API keys. On a server keep them outside the app folder (DataProtection:KeysPath) and back them up.
builder.Services.AddDataProtection().SetApplicationName("Marketplace4Travel")
    .PersistKeysToFileSystem(new DirectoryInfo(config["DataProtection:KeysPath"] ?? Path.Combine(builder.Environment.ContentRootPath, "keys")));
// Cluster mode: the keys live in the database so every server can read secrets saved on another (the folder's keys are copied in once).
if (Cluster.Enabled)
{
    var keysDir = config["DataProtection:KeysPath"] ?? Path.Combine(builder.Environment.ContentRootPath, "keys");
    builder.Services.AddOptions<Microsoft.AspNetCore.DataProtection.KeyManagement.KeyManagementOptions>()
        .Configure<IServiceScopeFactory>((o, sf) => o.XmlRepository = new DbXmlRepository(sf, keysDir));
}
builder.Services.AddScoped<ServiceBilling>();
builder.Services.AddScoped<ChannelService>();
builder.Services.AddScoped<ApiCallbackService>();
builder.Services.AddOnceJob<WebhookJob>(); // API booking callbacks: sends the outbox with retries (one server in cluster mode)
ApiCallbackService.AllowLocal = builder.Environment.IsDevelopment() || config.GetValue("ApiCallbacks:AllowLocal", false);
builder.Services.AddHttpClient("webhooks", c => { c.Timeout = TimeSpan.FromSeconds(10); c.MaxResponseContentBufferSize = 64 * 1024; })
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { ConnectCallback = ApiCallbackService.ConnectAsync, AllowAutoRedirect = false, UseProxy = false });
builder.Services.AddScoped<EventTicketService>();
builder.Services.AddScoped<PaymentClaimService>();
builder.Services.AddScoped<PaymentFollowUpService>();
builder.Services.AddScoped<TodoService>();
builder.Services.AddScoped<StaffService>();
builder.Services.AddScoped<AiService>();
builder.Services.AddScoped<AiCreditService>();
builder.Services.AddScoped<CustomerService>();
builder.Services.AddScoped<BookingCorrectionService>();
builder.Services.AddScoped<PromotionService>();
builder.Services.AddScoped<AiSearchService>();
builder.Services.AddScoped<ProductRequestService>();
builder.Services.AddOnceJob<ProductRequestJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<HealthService2>();
builder.Services.AddScoped<ClusterService>();
builder.Services.AddScoped<IpSecurityService>();
builder.Services.AddScoped<RoleAccessService>(); // roles & screen access (custom roles for admins and staff logins)
builder.Services.AddScoped<UploadGuard>(); // file uploads: sizes, limits, risky PDFs, clean photos
builder.Services.AddOnceJob<IpSecurityJob>(); // IP lookups, automatic blocks, suspicious-activity alerts
builder.Services.AddHostedService<ClusterJob>(); // cluster mode: heartbeat, jobs lease, settings reload, file sharing
builder.Services.AddHostedService<ServerSampler>(); // Health monitor: server sample every minute, alert check every 5
builder.Services.AddHostedService<WarmUpJob>(); // first login after a deploy no longer pays for warming the database (30 Nov 2026)
builder.Services.AddScoped<ProductivityService>();
builder.Services.AddScoped<SalesPulseService>();
builder.Services.AddScoped<OnboardingService>();
builder.Services.AddScoped<AgencyUsageService>();
builder.Services.AddScoped<TripTrackerService>();
builder.Services.AddScoped<ThemeService>();
builder.Services.AddScoped<CustomerBadgeService>();
builder.Services.AddScoped<AddOnService>();
builder.Services.AddScoped<TranslationService>();
builder.Services.AddScoped<KnowledgeService>();
builder.Services.AddScoped<ChatProductService>();
builder.Services.AddScoped<AdminChatService>();
builder.Services.AddScoped<SiteChatAddon>();
builder.Services.AddScoped<MiniSiteService>();
builder.Services.AddScoped<GiftCardService>();
builder.Services.AddScoped<AgencyAccountService>(); // credit / top-up + payment terms per My agent / Handshake buyer (3 Dec 2026)
builder.Services.AddScoped<RewardService>();
builder.Services.AddOnceJob<RewardJob>(); // booking rewards: rules give brand vouchers / coupons on matching bookings, waiting ones go out when stock is added
builder.Services.AddOnceJob<AgencyAccountJob>(); // account statements + due / overdue reminders
builder.Services.AddOnceJob<GiftCardJob>(); // gift cards: a booking paid with a card and then rejected / cancelled gives the amount back
builder.Services.AddScoped<MiniSiteCopyService>();
builder.Services.AddOnceJob<MiniSiteJob>(); // mini-sites: event sites close by themselves, addresses released, monthly renewals
builder.Services.AddScoped<SignupInterestService>();
builder.Services.AddScoped<KnowledgeDocService>();
builder.Services.AddScoped<TransferLimitService>();
builder.Services.AddOnceJob<KnowledgeJob>(); // support knowledge: built-in help in step, meaning vectors made
builder.Services.AddOnceJob<TranslationJob>(); // fills missing translations (AI first, free translator as backup)
builder.Services.AddScoped<SignupEmailService>(); // sign-up emails: confirm your email + approval email (28 Nov 2026)
builder.Services.AddScoped<SeatsService>();
builder.Services.AddOnceJob<SalesPulseJob>(); // sudden sales peak / drop alerts, every 15 min
builder.Services.AddScoped<SalesTargetService>();
builder.Services.AddScoped<CrmBillingService>();
builder.Services.AddScoped<AnnouncementService>();
builder.Services.AddScoped<CrmTriageService>(); // email sorting: type, priority, follow-up, assign, alerts
builder.Services.AddOnceJob<CrmBillingJob>(); // CRM usage pricing: charges usage over the free amounts from wallets, hourly
builder.Services.AddOnceJob<SalesTargetJob>(); // sales targets: achieved / behind pace alerts, Monday summary, every 30 min
builder.Services.AddScoped<StaffSlaService>();
builder.Services.AddOnceJob<StaffSlaJob>(); // Staff SLA: reminders, late alerts, daily summary per agency, every 10 min
builder.Services.AddOnceJob<ProductivityReportJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<SupplierApiService>();
// Airport services (26 Nov 2026): Airssist meet & greet / fast track (MP4's own account + agencies' own keys).
builder.Services.AddScoped<AirssistClient>();
builder.Services.AddScoped<AirportService>();
// Airportzo (27 Nov 2026): a second live airport-services supplier (MP4's own account + agencies' own logins).
builder.Services.AddScoped<AirportzoClient>();
builder.Services.AddScoped<AirportzoService>();
builder.Services.AddHttpClient("airportzo", c => { c.Timeout = TimeSpan.FromSeconds(40); c.MaxResponseContentBufferSize = 10 * 1024 * 1024; })
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment())); // supplier addresses: public internet only (27 Nov 2026)
// Sports Events 365 (26 Nov 2026): live sports tickets inside Events (MP4's own account + agencies' own accounts), ticket delivery polling.
builder.Services.AddScoped<Sports365Client>();
builder.Services.AddSingleton<Sports365Simulated>();
builder.Services.AddScoped<Sports365Api>();
builder.Services.AddScoped<Sports365Service>();
builder.Services.AddOnceJob<Sports365Job>(); // polls undelivered orders for their tickets (one server in cluster mode)
builder.Services.AddHttpClient("sports365", c => { c.Timeout = TimeSpan.FromSeconds(40); c.MaxResponseContentBufferSize = 20 * 1024 * 1024; })
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment())); // supplier addresses: public internet only (27 Nov 2026)
builder.Services.AddHttpClient("airssist", c => { c.Timeout = TimeSpan.FromSeconds(40); c.MaxResponseContentBufferSize = 10 * 1024 * 1024; })
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment())); // supplier addresses: public internet only (27 Nov 2026)
builder.Services.AddScoped<HomeShowcaseService>();
builder.Services.AddScoped<CmsService>();
builder.Services.AddScoped<GoogleMapsService>();
builder.Services.AddScoped<PlannerMaps>(); // AI Travel Planner: Google Places (New) / Routes, simulated, own place list
builder.Services.AddScoped<PlannerService>();
builder.Services.AddOnceJob<HomeShowcaseJob>(); // once-only job (one server in cluster mode)
// Supplier APIs: JCP answers are large (100+ KB per route) and can take a few seconds.
builder.Services.AddHttpClient("supplierapi", c => { c.Timeout = TimeSpan.FromSeconds(40); c.MaxResponseContentBufferSize = 8 * 1024 * 1024; })
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment())); // supplier addresses: public internet only (27 Nov 2026)
builder.Services.AddScoped<PublicViewService>();
builder.Services.AddScoped<ManualPayService>();
builder.Services.AddScoped<IssuedBookingService>();
builder.Services.AddScoped<JoinLinkService>();
builder.Services.AddScoped<AdminTwoFactor>();
builder.Services.AddHttpClient("nexa");
builder.Services.AddSingleton<IWaProvider, NexaProvider>();
builder.Services.AddSingleton<IWaProvider, SimulatedWaProvider>();
builder.Services.AddScoped<WhatsAppService>();
builder.Services.AddScoped<AccountingService>();
builder.Services.AddHostedService<WaRulesLoader>();
builder.Services.AddScoped<RoeService>();
builder.Services.AddOnceJob<RoeJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<PaymentAssistant>();
builder.Services.AddOnceJob<PaymentFollowUpJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<TicketResale>();
builder.Services.AddScoped<CatalogService>();
builder.Services.AddScoped<ProductSearch>();
builder.Services.AddScoped<AuditService>();
builder.Services.AddScoped<StockRisk>();
builder.Services.AddScoped<PlatformFees>();
builder.Services.AddScoped<LookToBook>();
builder.Services.AddScoped<TrustService>();
builder.Services.AddScoped<SlaReviewService>();
builder.Services.AddScoped<DemoActivity>();
builder.Services.AddScoped<ShowcaseData>();
builder.Services.AddScoped<CrmSampleData>();
builder.Services.AddScoped<AllProductsData>();
builder.Services.AddOnceJob<SampleDataJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<EagleService>();
builder.Services.AddHostedService<EagleJobs>();
builder.Services.AddScoped<CrmService>();
builder.Services.AddScoped<CrmInboxService>();
builder.Services.AddScoped<CrmAnalyticsService>();
builder.Services.AddScoped<CrmInsightService>();
builder.Services.AddScoped<PurchaseLevels>();
builder.Services.AddScoped<CrmAvailability>();
builder.Services.AddScoped<CelebrationService>();
builder.Services.AddScoped<EmailEnquiryService>();
builder.Services.AddScoped<AdService>();
builder.Services.AddScoped<TransferDistance>();
builder.Services.AddScoped<TransferRequestService>();
builder.Services.AddHttpClient("maps", c => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddOnceJob<CrmReminderJob>(); // once-only job (one server in cluster mode)
builder.Services.AddOnceJob<MailInJob>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<EscalationService>();
builder.Services.AddScoped<OfflineDealService>();
builder.Services.AddScoped<BookingChangeService>();
builder.Services.AddScoped<BookingTimelineService>();
builder.Services.AddScoped<AutoRenewService>();
builder.Services.AddScoped<VisaService>();
builder.Services.Configure<OcrOptions>(builder.Configuration.GetSection("Ocr"));
builder.Services.AddHttpClient("ocr", c => c.Timeout = TimeSpan.FromSeconds(40));
builder.Services.AddHttpClient("roe", c => { c.Timeout = TimeSpan.FromSeconds(20); c.MaxResponseContentBufferSize = 2_000_000; });
builder.Services.AddScoped<OcrService>();
builder.Services.AddScoped<TravellerDocService>();
builder.Services.AddScoped<DocsDueService>();
builder.Services.AddScoped<TripCheckService>(); // before-travel checklist (3 Dec 2026)
builder.Services.AddScoped<CashFlowService>(); // cash flow: agencies' money in vs out, MP4's own money forecast (3 Dec 2026)
builder.Services.AddScoped<ListingExpiryService>();
builder.Services.AddScoped<CustomerMessageService>();
builder.Services.AddScoped<BrochureService>();
builder.Services.AddOnceJob<CustomerMessageJob>(); // WhatsApp to end customers: ticket / voucher copy, travel reminder (one server in cluster mode)
builder.Services.AddOnceJob<ListingExpiryJob>(); // listing expiry: alerts N days before the last sale time, then off sale (one server in cluster mode)
builder.Services.AddOnceJob<TripCheckJob>(); // before-travel checklist: reminders, late alerts, traveller messages
builder.Services.AddOnceJob<DocsDueJob>(); // travellers' documents to upload later: reminders (one server in cluster mode)
builder.Services.AddSingleton<PlatformKeyStore>();
builder.Services.AddOnceJob<EscalationJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddOnceJob<TrustJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<PortalBalances>();
builder.Services.AddHostedService<LookJobs>();
builder.Services.AddOnceJob<PlatformFeeJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<Subscriptions>();
builder.Services.AddOnceJob<SubscriptionJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddOnceJob<AutoPricingJob>(); // once-only job (one server in cluster mode)
builder.Services.AddOnceJob<AuditJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddSingleton<GatewayClient>();
builder.Services.AddScoped<SellerGateways>();
builder.Services.AddOnceJob<BookingPayJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddOnceJob<TicketJobs>(); // once-only job (one server in cluster mode)
builder.Services.AddScoped<DealSettings>();
builder.Services.AddScoped<MarketPriceService>();
builder.Services.AddScoped<DealService>();
builder.Services.AddOnceJob<MarketPriceRefresher>(); // once-only job (one server in cluster mode)
// Admin-entered API addresses: public internet only, no redirects, answers capped (Infrastructure/SafeHttp.cs).
builder.Services.AddHttpClient("priceapi", c => { c.Timeout = TimeSpan.FromSeconds(30); c.MaxResponseContentBufferSize = SafeHttp.MaxResponseBytes; })
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment()));
builder.Services.AddScoped<InventoryWriter>();
builder.Services.AddScoped<NotificationService>();
builder.Services.AddScoped<PaymentFulfilment>();
builder.Services.AddScoped<PaymentGateway>();

// Messaging: emails and SMS are queued and sent in the background.
builder.Services.Configure<SmtpOptions>(config.GetSection("Smtp"));
builder.Services.AddSingleton<MessageQueue>();
builder.Services.AddSingleton<MailGuard>(); // email guard: mailboxes, speed limit, no repeats, daily cap, admin digest (28 Nov 2026)
builder.Services.AddScoped<MailDigestService>();
// MSG91: SMS, WhatsApp and alert calls (each channel is skipped and logged until its settings are filled in).
builder.Services.Configure<Msg91Options>(builder.Configuration.GetSection("Msg91"));
// STSNP's availability stream can take a minute: no client timeout, the search itself stops after 60 s (Infrastructure/Stsnp.cs).
builder.Services.AddHttpClient("stsnp", c => c.Timeout = Timeout.InfiniteTimeSpan)
    .ConfigurePrimaryHttpMessageHandler(() => SafeHttp.Handler(allowLocal: builder.Environment.IsDevelopment()));
builder.Services.AddHttpClient("msg91", c => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddSingleton<Msg91Sender>();
builder.Services.AddSingleton<ISmsSender>(sp => sp.GetRequiredService<Msg91Sender>());
builder.Services.AddSingleton<IAlertSender>(sp => sp.GetRequiredService<Msg91Sender>());
builder.Services.AddSingleton<IOtpSender, QueuedOtpSender>();
builder.Services.AddHostedService<MessageDispatcher>();
builder.Services.AddHostedService<MailGuardPump>(); // emails waiting for a free mailbox go back in the queue
builder.Services.AddScoped<PaymentAttemptService>();
builder.Services.AddScoped<PaymentRecheckService>();
builder.Services.AddOnceJob<PaymentRecheckJob>(); // "Check with Razorpay" by itself: unfinished payments of the last hours asked at the gateway, paid ones completed
builder.Services.AddOnceJob<PaymentAttemptJob>(); // payments started and not finished / failed: told once to the payer and admins
builder.Services.AddOnceJob<MailDigestJob>(); // MP4 admins' alert digest every few hours
builder.Services.AddScoped<MailService>();
builder.Services.AddHostedService<MailRulesLoader>();
builder.Services.AddScoped<ProductHealthService>();
builder.Services.AddScoped<TourService>();
builder.Services.AddHostedService<ListingCounterJob>();

// Payments
builder.Services.Configure<PaymentOptions>(config.GetSection("Payments"));
builder.Services.AddHttpClient("razorpay", c => c.Timeout = TimeSpan.FromSeconds(20));
builder.Services.AddHttpClient("paytm", c => c.Timeout = TimeSpan.FromSeconds(20));

builder.Services.AddControllers(o => o.Filters.Add<LookWatch>()) // eagle view: every search / view / quote is a look
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
// External API keys (v1 /api/v1/distribution, v2 /api/v2/partner): request-format errors come back in the one error shape {message} too.
builder.Services.PostConfigure<Microsoft.AspNetCore.Mvc.ApiBehaviorOptions>(o =>
{
    var standard = o.InvalidModelStateResponseFactory;
    o.InvalidModelStateResponseFactory = ctx =>
    {
        var path = ctx.HttpContext.Request.Path;
        if (!path.StartsWithSegments("/api/v1/distribution") && !path.StartsWithSegments("/api/v2/partner")) return standard(ctx);
        var errors = ctx.ModelState.Where(kv => kv.Value?.Errors.Count > 0)
            .ToDictionary(kv => kv.Key.TrimStart('$', '.'), kv => kv.Value!.Errors.Select(e => string.IsNullOrWhiteSpace(e.ErrorMessage) ? "Invalid value." : e.ErrorMessage).ToArray());
        var first = errors.SelectMany(kv => kv.Value.Select(m => kv.Key is "" or "req" ? m : $"{kv.Key}: {m}")).FirstOrDefault() ?? "The request is not valid.";
        if (errors.Keys.Any(k => k is "" or "req") && first.Contains("required", StringComparison.OrdinalIgnoreCase)) first = "Send a JSON body (Content-Type: application/json).";
        return new Microsoft.AspNetCore.Mvc.BadRequestObjectResult(new { message = $"Invalid request. {first}", errors });
    };
});
builder.Services.AddOpenApi();

var corsOrigins = config.GetSection("Cors:Origins").Get<string[]>() ?? ["http://localhost:5174"];
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(corsOrigins).AllowAnyHeader().AllowAnyMethod()));

PlatformRole.HandlesServiceIssues = builder.Configuration.GetValue("Platform:HandlesServiceIssues", false);
Phones.RequiredOnBookings = builder.Configuration.GetValue("Bookings:RequirePhone", true);
// Compressed answers (27 Nov 2026): API JSON, the app's scripts / styles and pages, Brotli then gzip, fastest level (cheap on the CPU).
// The login token travels in a header, not a cookie, so compressing over HTTPS is safe here. Compression:Enabled=false switches it off
// (e.g. when nginx already compresses). Server-sent event streams are not in the list, so they are never held back.
if (builder.Configuration.GetValue("Compression:Enabled", true))
{
    builder.Services.AddResponseCompression(o =>
    {
        o.EnableForHttps = true;
        o.Providers.Add<Microsoft.AspNetCore.ResponseCompression.BrotliCompressionProvider>();
        o.Providers.Add<Microsoft.AspNetCore.ResponseCompression.GzipCompressionProvider>();
        o.MimeTypes = Microsoft.AspNetCore.ResponseCompression.ResponseCompressionDefaults.MimeTypes.Concat(["image/svg+xml", "application/manifest+json"]);
    });
    builder.Services.Configure<Microsoft.AspNetCore.ResponseCompression.BrotliCompressionProviderOptions>(o => o.Level = System.IO.Compression.CompressionLevel.Fastest);
    builder.Services.Configure<Microsoft.AspNetCore.ResponseCompression.GzipCompressionProviderOptions>(o => o.Level = System.IO.Compression.CompressionLevel.Fastest);
}
var app = builder.Build();
app.UseForwardedHeaders();
if (app.Configuration.GetValue("Compression:Enabled", true)) app.UseResponseCompression();

// ---------- Errors: business rule errors become { message } with the right status ----------
app.UseExceptionHandler(errorApp => errorApp.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    var (status, message) = ex switch
    {
        AppException ae => (ae.StatusCode, ae.Message),
        UnauthorizedAccessException => (401, "Unauthorized"),
        DbUpdateConcurrencyException => (409, "The record was changed by someone else. Please refresh and try again."),
        _ => (500, "Something went wrong. Please try again.")
    };
    if (status == 500) app.Logger.LogError(ex, "Unhandled error");
    ctx.Response.StatusCode = status;
    await ctx.Response.WriteAsJsonAsync(new { message });
}));

if (app.Environment.IsDevelopment()) app.MapOpenApi();

// Content-Security-Policy (VAPT and PCI DSS 6.4.3, 25 Nov 2026): scripts only from the site, the payment gateways (Razorpay, Paytm) and
// Google Maps; no inline or eval'd scripts. Styles allow inline (React style props, Leaflet maps). On outside Development; Security:Csp=false
// switches it off, Security:Csp=true switches it on in Development (to test).
var csp = app.Configuration.GetValue<bool?>("Security:Csp") ?? !app.Environment.IsDevelopment();
const string Gw = "https://*.razorpay.com https://*.paytm.in https://*.paytm.com";
const string Gm = "https://*.googleapis.com https://*.gstatic.com https://*.google.com";
const string Csp = "default-src 'self'; " +
    $"script-src 'self' {Gw} {Gm}; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' data: https://fonts.gstatic.com; " +
    "img-src 'self' data: blob: https:; " +
    $"connect-src 'self' {Gw} {Gm}; " +
    $"frame-src 'self' {Gw} https://*.google.com; " +
    "worker-src 'self' blob:; manifest-src 'self'; media-src 'self' blob: https:; " +
    $"object-src 'none'; base-uri 'self'; form-action 'self' {Gw}; frame-ancestors 'self'";

// Security headers on every answer; uploaded files can never run as a page.
app.Use((ctx, next) =>
{
    var h = ctx.Response.Headers;
    h["X-Content-Type-Options"] = "nosniff";
    h["X-Frame-Options"] = "SAMEORIGIN";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    // Ask Chromium browsers for the exact OS version / device model / browser version (shown on critical alert emails).
    h["Accept-CH"] = "Sec-CH-UA-Platform-Version, Sec-CH-UA-Model, Sec-CH-UA-Full-Version-List";
    h["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=(self), usb=(), payment=(self \"https://checkout.razorpay.com\" \"https://api.razorpay.com\")";
    if (ctx.Request.Path.StartsWithSegments("/uploads")) h["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'";
    else if (csp) h["Content-Security-Policy"] = Csp;
    return next();
});
// HSTS: nginx on the live server already sends it (1 year); the app adds its own only when asked (Security:AppHsts), so there is one header.
if (!app.Environment.IsDevelopment() && app.Configuration.GetValue("Security:AppHsts", false)) app.UseHsts();
app.UseCors();
app.UseRateLimiter();
app.UseMiddleware<PerfMiddleware>(); // Health monitor: times every /api request
app.UseMiddleware<IpBlockGate>(); // Access & IP security: blocked IPs / countries
app.UseMiddleware<WafGate>(); // web application firewall: attack patterns, scanner probes, bad bots, rate limits per IP (Off / Monitor / Block)
app.UseMiddleware<CmsSeoMiddleware>(); // published pages' SEO title / description in the HTML
app.UseDefaultFiles();
app.UseStaticFiles();
var uploadsRoot = Marketplace4Travel.Api.Controllers.UploadsController.UploadsRoot(app.Environment, config);
Directory.CreateDirectory(uploadsRoot);
// Cluster mode: a picture uploaded on another server is fetched from the database the first time it is asked for here.
if (Cluster.Enabled)
    app.Use(async (ctx, next) =>
    {
        if (ctx.Request.Path.StartsWithSegments("/uploads", out var rest) && rest.HasValue && !File.Exists(Path.Combine(uploadsRoot, rest.Value!.TrimStart('/'))))
            await ClusterJob.FetchUploadAsync(ctx.RequestServices.GetRequiredService<AppDbContext>(), uploadsRoot, rest.Value!);
        await next();
    });
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new Microsoft.Extensions.FileProviders.PhysicalFileProvider(uploadsRoot),
    RequestPath = "/uploads"
});
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<AdvertiserGate>();
app.UseMiddleware<RoleAccessGate>(); // custom roles: Off / View / Full per screen area
app.UseMiddleware<StaffGate>(); // agency staff logins: what each staff role may change

// Admin team roles: Finance / Support may change only their areas, Read-only changes nothing (see AuditService.CanWrite).
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/api/admin") && !ctx.Items.ContainsKey(RoleAccessGate.Handled) && !HttpMethods.IsGet(ctx.Request.Method) && ctx.User.IsInRole(nameof(Marketplace4Travel.Api.Domain.UserRole.Admin))
        && int.TryParse(ctx.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value, out var adminId))
    {
        var db = ctx.RequestServices.GetRequiredService<AppDbContext>();
        var role = await db.Users.Where(u => u.Id == adminId).Select(u => u.AdminRole).FirstOrDefaultAsync();
        if (!AuditService.CanWrite(role, ctx.Request.Path.Value ?? ""))
        {
            ctx.Response.StatusCode = 403;
            await ctx.Response.WriteAsJsonAsync(new { message = $"Your admin role ({AuditService.RoleName(role)}) can't change this. Ask a Super admin." });
            return;
        }
    }
    await next();
});
app.MapControllers();
app.MapGet("/api/health", () => Results.Ok(new { status = "ok", time = DateTime.UtcNow }));
// Unknown API routes return a 404 instead of falling through to the SPA.
app.Map("/api/{**rest}", () => Results.NotFound(new { message = "Not found" }));
// In production the built React app is served from wwwroot, so unknown routes fall back to index.html.
app.MapFallbackToFile("index.html");

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await db.Database.EnsureCreatedAsync();
    using (AuditScope.Suppress()) // demo/first-run data isn't real activity
    {
        using (Marketplace4Travel.Api.Domain.Products.Everything())
        await Seeder.SeedAsync(db, scope.ServiceProvider.GetRequiredService<MarketService>(), config, app.Logger);
        await scope.ServiceProvider.GetRequiredService<MarketPriceService>().EnsureProvidersAsync();
        if (config.GetValue("Seed:DemoData", false)) await scope.ServiceProvider.GetRequiredService<TicketResale>().SeedDemoAsync();
    }
    await scope.ServiceProvider.GetRequiredService<AuditService>().EnsureRulesAsync();
    await scope.ServiceProvider.GetRequiredService<PlatformKeyStore>().LoadAsync(); // keys saved on screen
}

Waf.Warm(); // the firewall's patterns built before the first visitor (a cold first match could time out)
app.Run();
