using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<OtpCode> OtpCodes => Set<OtpCode>();
    public DbSet<Inventory> Inventories => Set<Inventory>();
    public DbSet<InventorySelectedAgent> InventorySelectedAgents => Set<InventorySelectedAgent>();
    public DbSet<Connection> Connections => Set<Connection>();
    public DbSet<Booking> Bookings => Set<Booking>();
    public DbSet<LedgerEntry> LedgerEntries => Set<LedgerEntry>();
    public DbSet<PlanRequest> PlanRequests => Set<PlanRequest>();
    public DbSet<SupportTicket> SupportTickets => Set<SupportTicket>();
    public DbSet<ContactMessage> ContactMessages => Set<ContactMessage>();
    public DbSet<InventoryRate> InventoryRates => Set<InventoryRate>();
    public DbSet<StockChange> StockChanges => Set<StockChange>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<PlanPrice> PlanPrices => Set<PlanPrice>();
    public DbSet<Market> Markets => Set<Market>();
    public DbSet<UserFxRate> UserFxRates => Set<UserFxRate>();
    public DbSet<RoeRate> RoeRates => Set<RoeRate>();
    public DbSet<SiteSetting> SiteSettings => Set<SiteSetting>();
    public DbSet<MarketPriceQuote> MarketPriceQuotes => Set<MarketPriceQuote>();
    public DbSet<PriceProvider> PriceProviders => Set<PriceProvider>();
    public DbSet<SellerAccount> SellerAccounts => Set<SellerAccount>();
    public DbSet<ServiceUsage> ServiceUsages => Set<ServiceUsage>();
    public DbSet<Portal> Portals => Set<Portal>();
    public DbSet<PortalCustomer> PortalCustomers => Set<PortalCustomer>();
    public DbSet<ApiPartner> ApiPartners => Set<ApiPartner>();
    public DbSet<ChannelOrder> ChannelOrders => Set<ChannelOrder>();
    public DbSet<ApiCallback> ApiCallbacks => Set<ApiCallback>();
    public DbSet<WebhookDelivery> WebhookDeliveries => Set<WebhookDelivery>();
    public DbSet<TicketListing> TicketListings => Set<TicketListing>();
    public DbSet<TicketReport> TicketReports => Set<TicketReport>();
    public DbSet<AgencyMailAccount> AgencyMailAccounts => Set<AgencyMailAccount>();
    public DbSet<MailDigestItem> MailDigestItems => Set<MailDigestItem>();
    public DbSet<Translation> Translations => Set<Translation>();
    public DbSet<KbArticle> KbArticles => Set<KbArticle>();
    public DbSet<KbChunk> KbChunks => Set<KbChunk>();
    public DbSet<KbQuestion> KbQuestions => Set<KbQuestion>();
    public DbSet<Announcement> Announcements => Set<Announcement>();
    public DbSet<AnnouncementRecipient> AnnouncementRecipients => Set<AnnouncementRecipient>();
    public DbSet<ListingStat> ListingStats => Set<ListingStat>();
    public DbSet<TourProgress> TourProgress => Set<TourProgress>();
    public DbSet<EventTicket> EventTickets => Set<EventTicket>();
    public DbSet<PaymentClaim> PaymentClaims => Set<PaymentClaim>();
    public DbSet<PaymentNote> PaymentNotes => Set<PaymentNote>();
    public DbSet<TodoTask> TodoTasks => Set<TodoTask>();
    public DbSet<StaffMember> StaffMembers => Set<StaffMember>();
    public DbSet<BookingCorrection> BookingCorrections => Set<BookingCorrection>();
    public DbSet<AiUsage> AiUsages => Set<AiUsage>();
    public DbSet<AgencyCustomer> AgencyCustomers => Set<AgencyCustomer>();
    public DbSet<Promotion> Promotions => Set<Promotion>();
    public DbSet<PromotionRedemption> PromotionRedemptions => Set<PromotionRedemption>();
    public DbSet<ProductRequest> ProductRequests => Set<ProductRequest>();
    public DbSet<ProductRequestOffer> ProductRequestOffers => Set<ProductRequestOffer>();
    public DbSet<ProductRequestMessage> ProductRequestMessages => Set<ProductRequestMessage>();
    public DbSet<ProductRequestPref> ProductRequestPrefs => Set<ProductRequestPref>();
    public DbSet<SupplierConnection> SupplierConnections => Set<SupplierConnection>();
    public DbSet<AirssistBooking> AirssistBookings => Set<AirssistBooking>();
    public DbSet<AirportzoBooking> AirportzoBookings => Set<AirportzoBooking>();
    public DbSet<Sports365Order> Sports365Orders => Set<Sports365Order>();
    public DbSet<HomeSnapshot> HomeSnapshots => Set<HomeSnapshot>();
    public DbSet<CmsPage> CmsPages => Set<CmsPage>();
    public DbSet<CmsVersion> CmsVersions => Set<CmsVersion>();
    public DbSet<CrmLead> CrmLeads => Set<CrmLead>();
    public DbSet<CrmActivity> CrmActivities => Set<CrmActivity>();
    public DbSet<CrmEmail> CrmEmails => Set<CrmEmail>();
    public DbSet<WhatsAppMessage> WhatsAppMessages => Set<WhatsAppMessage>();
    public DbSet<AcctAccount> AcctAccounts => Set<AcctAccount>();
    public DbSet<AcctEntry> AcctEntries => Set<AcctEntry>();
    public DbSet<AcctLine> AcctLines => Set<AcctLine>();
    public DbSet<ClusterNode> ClusterNodes => Set<ClusterNode>();
    public DbSet<ClusterLease> ClusterLeases => Set<ClusterLease>();
    public DbSet<StoredFile> StoredFiles => Set<StoredFile>();
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();
    public DbSet<IpInfo> IpInfos => Set<IpInfo>();
    public DbSet<IpBlock> IpBlocks => Set<IpBlock>();
    public DbSet<UploadLog> UploadLogs => Set<UploadLog>();
    public DbSet<SalesTarget> SalesTargets => Set<SalesTarget>();
    public DbSet<StaffAssignment> StaffAssignments => Set<StaffAssignment>();
    public DbSet<TripCheck> TripChecks => Set<TripCheck>();
    public DbSet<StaffSlaAlert> StaffSlaAlerts => Set<StaffSlaAlert>();
    public DbSet<PlannerTrip> PlannerTrips => Set<PlannerTrip>();
    public DbSet<Brochure> Brochures => Set<Brochure>();
    public DbSet<MiniSite> MiniSites => Set<MiniSite>();
    public DbSet<GiftCardType> GiftCardTypes => Set<GiftCardType>();
    public DbSet<GiftCard> GiftCards => Set<GiftCard>();
    public DbSet<GiftCardUse> GiftCardUses => Set<GiftCardUse>();
    public DbSet<RewardPool> RewardPools => Set<RewardPool>();
    public DbSet<RewardCode> RewardCodes => Set<RewardCode>();
    public DbSet<RewardRule> RewardRules => Set<RewardRule>();
    public DbSet<RewardGrant> RewardGrants => Set<RewardGrant>();
    public DbSet<PlannerUsage> PlannerUsages => Set<PlannerUsage>();
    public DbSet<AdCampaign> AdCampaigns => Set<AdCampaign>();
    public DbSet<AdEvent> AdEvents => Set<AdEvent>();
    public DbSet<AdReward> AdRewards => Set<AdReward>();
    public DbSet<TransferRequest> TransferRequests => Set<TransferRequest>();
    public DbSet<TransferQuote> TransferQuotes => Set<TransferQuote>();
    public DbSet<LookDetail> LookDetails => Set<LookDetail>();
    public DbSet<TicketSale> TicketSales => Set<TicketSale>();
    public DbSet<FlightEnquiry> FlightEnquiries => Set<FlightEnquiry>();
    public DbSet<SellerGateway> SellerGateways => Set<SellerGateway>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<AlertRule> AlertRules => Set<AlertRule>();
    public DbSet<SubscriptionPeriod> SubscriptionPeriods => Set<SubscriptionPeriod>();
    public DbSet<PlatformFee> PlatformFees => Set<PlatformFee>();
    public DbSet<PlatformBill> PlatformBills => Set<PlatformBill>();
    public DbSet<LookStat> LookStats => Set<LookStat>();
    public DbSet<PortalBalanceEntry> PortalBalanceEntries => Set<PortalBalanceEntry>();
    public DbSet<SupplierTrust> SupplierTrusts => Set<SupplierTrust>();
    public DbSet<SupplierDocument> SupplierDocuments => Set<SupplierDocument>();
    public DbSet<SupplierRating> SupplierRatings => Set<SupplierRating>();
    public DbSet<TravellerReview> TravellerReviews => Set<TravellerReview>();
    public DbSet<SlaBreach> SlaBreaches => Set<SlaBreach>();
    public DbSet<Penalty> Penalties => Set<Penalty>();
    public DbSet<Complaint> Complaints => Set<Complaint>();
    public DbSet<ChatMessage> ChatMessages => Set<ChatMessage>();
    public DbSet<ChatRead> ChatReads => Set<ChatRead>();
    public DbSet<ManualBooking> ManualBookings => Set<ManualBooking>();
    public DbSet<BookingChange> BookingChanges => Set<BookingChange>();
    public DbSet<AutoRenewal> AutoRenewals => Set<AutoRenewal>();
    public DbSet<VisaApplication> VisaApplications => Set<VisaApplication>();
    public DbSet<VisaDocument> VisaDocuments => Set<VisaDocument>();
    public DbSet<VisaEvent> VisaEvents => Set<VisaEvent>();
    public DbSet<OcrScan> OcrScans => Set<OcrScan>();
    public DbSet<TravellerDocument> TravellerDocuments => Set<TravellerDocument>();

    protected override void ConfigureConventions(ModelConfigurationBuilder builder)
    {
        builder.Properties<decimal>().HavePrecision(18, 2);
        builder.Properties<string>().HaveMaxLength(500);
    }

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<User>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique();
            e.HasIndex(x => x.Phone);
            e.HasIndex(x => x.ReferralCode).IsUnique();
            e.Property(x => x.About).HasMaxLength(4000);
            e.Property(x => x.TimeZone).HasMaxLength(40);
            e.Ignore(x => x.FullName);
        });

        b.Entity<OtpCode>(e =>
        {
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Inventory>(e =>
        {
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.Visibility, x.Status, x.Category });
            e.Property(x => x.Description).HasMaxLength(8000);
            e.Property(x => x.AttributesJson).HasMaxLength(8000);
            e.Property(x => x.ImagesJson).HasMaxLength(4000);
            e.Property(x => x.Inclusions).HasMaxLength(4000);
            e.Property(x => x.Exclusions).HasMaxLength(4000);
            e.Property(x => x.CancellationPolicy).HasMaxLength(4000);
            e.Property(x => x.Terms).HasMaxLength(4000);
        });

        b.Entity<InventorySelectedAgent>(e =>
        {
            e.HasKey(x => new { x.InventoryId, x.AgentId });
            e.HasOne(x => x.Inventory).WithMany(i => i.SelectedAgents).HasForeignKey(x => x.InventoryId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Agent).WithMany().HasForeignKey(x => x.AgentId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Connection>(e =>
        {
            e.HasIndex(x => new { x.BuyerId, x.SellerId }).IsUnique();
            e.HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
            e.Ignore(x => x.CreditAvailable);
        });

        b.Entity<Booking>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasOne(x => x.Inventory).WithMany().HasForeignKey(x => x.InventoryId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Connection).WithMany().HasForeignKey(x => x.ConnectionId).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.TravellersJson).HasMaxLength(8000);
            e.Property(x => x.Notes).HasMaxLength(2000);
            e.Property(x => x.SellerNotes).HasMaxLength(2000);
            e.Property(x => x.SupplierPnr).HasMaxLength(300);
            e.Property(x => x.CostAmount).HasPrecision(18, 2);
        });

        b.Entity<LedgerEntry>(e =>
        {
            e.HasOne(x => x.Connection).WithMany().HasForeignKey(x => x.ConnectionId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<PlanRequest>(e =>
        {
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<SupportTicket>(e =>
        {
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Message).HasMaxLength(4000);
            e.Property(x => x.Reply).HasMaxLength(4000);
        });

        b.Entity<ContactMessage>(e => e.Property(x => x.Message).HasMaxLength(4000));

        b.Entity<User>().Property(x => x.Address).HasMaxLength(1000);
        b.Entity<Inventory>().Ignore(x => x.IsPerNight);
        b.Entity<Booking>(e =>
        {
            e.Property(x => x.TicketDetails).HasMaxLength(4000);
            e.HasIndex(x => new { x.SellerId, x.InvoiceNumber }).IsUnique();
        });

        b.Entity<InventoryRate>(e =>
        {
            e.HasIndex(x => new { x.InventoryId, x.Date }).IsUnique();
            e.Property(x => x.BucketsJson).HasMaxLength(4000);
            e.Property(x => x.PurchaseCost).HasPrecision(18, 2);
            e.HasOne(x => x.Inventory).WithMany(i => i.Rates).HasForeignKey(x => x.InventoryId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Notification>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.IsRead, x.Id });
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Message).HasMaxLength(2000);
        });

        b.Entity<Payment>(e =>
        {
            e.HasIndex(x => x.GatewayOrderId).IsUnique();
            // Concurrency check: two requests confirming the same payment at once (browser verify + webhook, or a replay) can't both fulfil it.
            e.Property(x => x.Status).IsConcurrencyToken();
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Connection).WithMany().HasForeignKey(x => x.ConnectionId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Booking>(e =>
        {
            e.Property(x => x.BuyerPaymentNote).HasMaxLength(1000);
            e.HasIndex(x => new { x.SellerId, x.Status });
        });

        b.Entity<PlanPrice>(e => e.HasKey(x => x.Tier));

        b.Entity<Market>(e => { e.HasKey(x => x.Code); e.Property(x => x.Code).HasMaxLength(8); });
        b.Entity<TicketListing>(e =>
        {
            e.HasIndex(x => new { x.Status, x.ShowAt });
            e.HasIndex(x => x.BookingRef);
            e.HasIndex(x => x.TicketFileHash);
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.FacePrice).HasPrecision(18, 2);
            e.Property(x => x.Price).HasPrecision(18, 2);
        });
        b.Entity<TicketSale>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasOne(x => x.Listing).WithMany().HasForeignKey(x => x.ListingId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.BuyerUser).WithMany().HasForeignKey(x => x.BuyerUserId).OnDelete(DeleteBehavior.SetNull);
            foreach (var p in new[] { "Price", "BuyerFee", "SellerFee", "Total", "SellerPayout" }) e.Property(p).HasPrecision(18, 2);
        });
        b.Entity<Portal>(e =>
        {
            e.HasIndex(x => x.Slug).IsUnique();
            e.HasIndex(x => x.OwnerId).IsUnique();
            e.HasIndex(x => x.Subdomain);
            e.HasIndex(x => x.CustomDomain);
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.B2BMarkup).HasPrecision(18, 2);
            e.Property(x => x.B2CMarkup).HasPrecision(18, 2);
        });
        b.Entity<PortalCustomer>(e =>
        {
            e.HasIndex(x => new { x.PortalId, x.Email }).IsUnique();
            e.HasOne(x => x.Portal).WithMany().HasForeignKey(x => x.PortalId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.CreditLimit).HasPrecision(18, 2);
            e.Property(x => x.MarkupValue).HasPrecision(18, 2);
        });
        b.Entity<ApiPartner>(e =>
        {
            e.HasIndex(x => x.KeyHash).IsUnique();
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.MarkupValue).HasPrecision(18, 2);
            e.Property(x => x.CreditLimit).HasPrecision(18, 2);
        });
        b.Entity<ChannelOrder>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => new { x.OwnerId, x.CreatedAt });
            e.HasIndex(x => x.MiniSiteId);
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Portal).WithMany().HasForeignKey(x => x.PortalId).OnDelete(DeleteBehavior.SetNull);
            e.HasOne(x => x.PortalCustomer).WithMany().HasForeignKey(x => x.PortalCustomerId).OnDelete(DeleteBehavior.SetNull);
            e.HasOne(x => x.ApiPartner).WithMany().HasForeignKey(x => x.ApiPartnerId).OnDelete(DeleteBehavior.SetNull);
            e.HasOne(x => x.Inventory).WithMany().HasForeignKey(x => x.InventoryId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.SetNull);
            foreach (var p in new[] { "UnitPrice", "TotalAmount", "CostAmount" }) e.Property(p).HasPrecision(18, 2);
        });
        // API booking callbacks (26 Nov 2026): settings per key and the outbox / delivery log.
        b.Entity<ApiCallback>(e =>
        {
            e.HasIndex(x => new { x.OwnerId, x.ApiPartnerId });
            e.HasOne(x => x.Owner).WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.ApiPartner).WithMany().HasForeignKey(x => x.ApiPartnerId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Url).HasMaxLength(1000);
            e.Property(x => x.SecretEncrypted).HasMaxLength(2000);
            e.Property(x => x.SecretHint).HasMaxLength(40);
            e.Property(x => x.Events).HasMaxLength(1000);
        });
        b.Entity<WebhookDelivery>(e =>
        {
            e.HasIndex(x => new { x.DeliveredAt, x.FailedAt, x.NextAttemptAt });
            e.HasIndex(x => new { x.OwnerId, x.CreatedAt });
            e.HasIndex(x => x.EventId);
            e.Property(x => x.Url).HasMaxLength(1000);
            e.Property(x => x.EventType).HasMaxLength(60);
            e.Property(x => x.EventId).HasMaxLength(60);
            e.Property(x => x.Reference).HasMaxLength(60);
            e.Property(x => x.PayloadJson).HasMaxLength(20000);
            e.Property(x => x.LastError).HasMaxLength(1000);
        });
        b.Entity<PriceProvider>(e => e.Property(x => x.CostPerCall).HasPrecision(18, 4));
        b.Entity<SellerAccount>(e =>
        {
            e.HasKey(x => x.UserId);
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.WalletBalance).HasPrecision(18, 2);
            e.Property(x => x.PayLaterLimit).HasPrecision(18, 2);
        });
        b.Entity<ServiceUsage>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.CreatedAt });
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Amount).HasPrecision(18, 2);
        });
        b.Entity<SiteSetting>(e => { e.HasKey(x => x.Key); e.Property(x => x.Key).HasMaxLength(80); });
        b.Entity<MarketPriceQuote>(e =>
        {
            e.HasIndex(x => x.Key).IsUnique();
            e.Property(x => x.LowestPrice).HasPrecision(18, 2);
            e.Property(x => x.TypicalLow).HasPrecision(18, 2);
            e.Property(x => x.TypicalHigh).HasPrecision(18, 2);
        });
        b.Entity<UserFxRate>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.Currency }).IsUnique();
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Rate).HasPrecision(18, 6);
        });
        b.Entity<User>().HasIndex(x => x.MarketCode);
        b.Entity<User>().HasIndex(x => x.AccountManagerId);
        b.Entity<StockChange>().HasIndex(x => new { x.InventoryId, x.CreatedAt });
        b.Entity<StockChange>().Property(x => x.Note).HasMaxLength(500);
        b.Entity<Inventory>(e =>
        {
            e.Ignore(x => x.IsResale);
            e.Property(x => x.ResaleFxRate).HasPrecision(18, 6);
            e.HasOne(x => x.SourceInventory).WithMany().HasForeignKey(x => x.SourceInventoryId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.RootInventoryId);
        });
        b.Entity<Booking>(e =>
        {
            e.HasOne(x => x.UpstreamBooking).WithMany().HasForeignKey(x => x.UpstreamBookingId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.UpstreamBookingId);
        });

        // Long text. Text columns default to 500 characters (see ConfigureConventions). SQLite ignores lengths,
        // but PostgreSQL and SQL Server enforce them, so every field that can be longer needs its own limit.
        b.Entity<Inventory>().Property(x => x.RateCardJson).HasMaxLength(60000); // transfers carry more per service
        b.Entity<Inventory>().Property(x => x.PackageJson).HasMaxLength(60000);
        b.Entity<Inventory>().Property(x => x.BusJson).HasMaxLength(60000);
        b.Entity<Inventory>().Property(x => x.CruiseJson).HasMaxLength(200000);
        b.Entity<Inventory>().Property(x => x.HotelJson).HasMaxLength(4000);
        b.Entity<Inventory>().Property(x => x.FareBucketsJson).HasMaxLength(4000);
        b.Entity<Inventory>().Property(x => x.EventJson).HasMaxLength(400000);
        b.Entity<Booking>().Property(x => x.Tickets).HasMaxLength(4000);
        b.Entity<EventTicket>().HasIndex(x => x.Code).IsUnique();
        b.Entity<RoeRate>().Property(x => x.PerUsd).HasPrecision(18, 8);
        b.Entity<RoeRate>().Property(x => x.Currency).HasMaxLength(3);
        b.Entity<RoeRate>().Property(x => x.Source).HasMaxLength(60);
        b.Entity<RoeRate>().HasIndex(x => new { x.Day, x.Currency });
        b.Entity<PaymentClaim>().Property(x => x.Amount).HasPrecision(18, 2);
        b.Entity<PaymentClaim>().Property(x => x.ReceivedAmount).HasPrecision(18, 2);
        b.Entity<PaymentClaim>().Property(x => x.Origin).HasMaxLength(10);
        b.Entity<PaymentClaim>().Property(x => x.RefKey).HasMaxLength(100);
        b.Entity<PaymentClaim>().HasIndex(x => x.RefKey);
        b.Entity<PaymentClaim>().HasIndex(x => new { x.BuyerId, x.Status });
        b.Entity<PaymentClaim>().Ignore(x => x.Final);
        b.Entity<Booking>().Property(x => x.PaidAmount).HasPrecision(18, 2);
        b.Entity<PaymentNote>().Property(x => x.Text).HasMaxLength(1000);
        b.Entity<PaymentNote>().Property(x => x.Key).HasMaxLength(100);
        b.Entity<PaymentNote>().Property(x => x.Amount).HasPrecision(18, 2);
        b.Entity<PaymentNote>().HasIndex(x => x.BookingId);
        b.Entity<PaymentNote>().HasIndex(x => x.ConnectionId);
        b.Entity<PaymentNote>().HasIndex(x => x.Key);
        b.Entity<TodoTask>().Property(x => x.Title).HasMaxLength(200);
        b.Entity<TodoTask>().Property(x => x.Notes).HasMaxLength(2000);
        b.Entity<TodoTask>().Property(x => x.AssignedTo).HasMaxLength(80);
        b.Entity<TodoTask>().Property(x => x.Reference).HasMaxLength(60);
        b.Entity<TodoTask>().HasIndex(x => new { x.UserId, x.DoneAt });
        b.Entity<TodoTask>().HasIndex(x => x.CreatedById);
        b.Entity<SupplierConnection>(e =>
        {
            e.Property(x => x.Type).HasMaxLength(30);
            e.Property(x => x.Name).HasMaxLength(80);
            e.Property(x => x.Environment).HasMaxLength(10);
            e.Property(x => x.Login).HasMaxLength(120);
            e.Property(x => x.SecretEncrypted).HasMaxLength(2000);
            e.Property(x => x.IpAddress).HasMaxLength(60);
            e.Property(x => x.Airlines).HasMaxLength(200);
            e.Property(x => x.AdminNote).HasMaxLength(500);
            e.Property(x => x.LastError).HasMaxLength(400);
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.SellerId);
        });
        b.Entity<Inventory>().HasIndex(x => x.SupplierConnectionId);
        b.Entity<AirssistBooking>(e =>
        {
            e.Property(x => x.Uid).HasMaxLength(100);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Error).HasMaxLength(500);
            e.Property(x => x.RequestJson).HasMaxLength(8000);
            e.Property(x => x.PartyNet).HasPrecision(18, 2);
            e.Property(x => x.Currency).HasMaxLength(10);
            e.Property(x => x.ServiceType).HasMaxLength(20);
            e.Property(x => x.Airport).HasMaxLength(10);
            e.Property(x => x.PackageName).HasMaxLength(150);
            e.Property(x => x.RefundReference).HasMaxLength(100);
            e.HasIndex(x => x.BookingId).IsUnique();
            e.HasIndex(x => x.Status);
        });
        b.Entity<AirportzoBooking>(e =>
        {
            e.Property(x => x.BookingNumber).HasMaxLength(100);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Error).HasMaxLength(500);
            e.Property(x => x.RequestJson).HasMaxLength(8000);
            e.Property(x => x.PartyNet).HasPrecision(18, 2);
            e.Property(x => x.Currency).HasMaxLength(10);
            e.Property(x => x.ServiceType).HasMaxLength(20);
            e.Property(x => x.Airport).HasMaxLength(10);
            e.Property(x => x.Terminal).HasMaxLength(10);
            e.Property(x => x.PackageName).HasMaxLength(150);
            e.Property(x => x.ServiceToken).HasMaxLength(50);
            e.Property(x => x.ETicketPath).HasMaxLength(200);
            e.Property(x => x.ETicketName).HasMaxLength(150);
            e.Property(x => x.ETicketHash).HasMaxLength(64);
            e.Property(x => x.PolicyJson).HasMaxLength(2000);
            e.Property(x => x.RemoteStatus).HasMaxLength(50);
            e.Property(x => x.CancellationFee).HasPrecision(18, 2);
            e.Property(x => x.RefundedAmount).HasPrecision(18, 2);
            e.Property(x => x.RefundReference).HasMaxLength(100);
            e.HasIndex(x => x.BookingId).IsUnique();
            e.HasIndex(x => x.Status);
            e.HasIndex(x => x.ETicketHash);
        });
        b.Entity<Sports365Order>(e =>
        {
            e.Property(x => x.BrokerOrderId).HasMaxLength(100);
            e.Property(x => x.EventId).HasMaxLength(100);
            e.Property(x => x.EventName).HasMaxLength(200);
            e.Property(x => x.TicketOptionId).HasMaxLength(100);
            e.Property(x => x.TicketCategory).HasMaxLength(150);
            e.Property(x => x.PartyNet).HasPrecision(18, 2);
            e.Property(x => x.Currency).HasMaxLength(10);
            e.Property(x => x.Status).HasMaxLength(20);
            e.Property(x => x.Error).HasMaxLength(500);
            e.Property(x => x.RequestJson).HasMaxLength(8000);
            e.Property(x => x.DeliveryMethod).HasMaxLength(100);
            e.Property(x => x.TicketFiles).HasMaxLength(2000);
            e.Property(x => x.RefundReference).HasMaxLength(100);
            e.HasIndex(x => x.BookingId).IsUnique();
            e.HasIndex(x => x.Status);
        });
        b.Entity<HomeSnapshot>().Property(x => x.Json).HasMaxLength(2_000_000);
        b.Entity<CmsPage>(e =>
        {
            e.Property(x => x.Slug).HasMaxLength(60);
            e.HasIndex(x => x.Slug).IsUnique();
            e.Property(x => x.DraftJson).HasMaxLength(400_000);
            e.Property(x => x.PublishedJson).HasMaxLength(400_000);
            e.Property(x => x.DraftBy).HasMaxLength(200);
            e.Property(x => x.PublishedBy).HasMaxLength(200);
        });
        b.Entity<CmsVersion>(e => { e.Property(x => x.Json).HasMaxLength(400_000); e.Property(x => x.PublishedBy).HasMaxLength(200); e.HasIndex(x => x.PageId); });
        b.Entity<PaymentClaim>().HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PaymentClaim>().HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<PaymentClaim>().HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<PaymentClaim>().HasIndex(x => new { x.SellerId, x.Status });
        b.Entity<PaymentClaim>().HasIndex(x => x.ConnectionId);
        b.Entity<CrmLead>().Property(x => x.Value).HasPrecision(18, 2);
        b.Entity<CrmLead>().Property(x => x.Notes).HasMaxLength(2000);
        b.Entity<BookingCorrection>().Property(x => x.CurrentValue).HasMaxLength(2000);
        b.Entity<BookingCorrection>().Property(x => x.NewValue).HasMaxLength(2000);
        b.Entity<BookingCorrection>().Property(x => x.AppliedValue).HasMaxLength(2000);
        b.Entity<BookingCorrection>().Property(x => x.Reason).HasMaxLength(1000);
        b.Entity<BookingCorrection>().HasIndex(x => new { x.Status, x.BookingId });
        b.Entity<BookingCorrection>().HasOne(x => x.RequestedBy).WithMany().HasForeignKey(x => x.RequestedById).OnDelete(DeleteBehavior.Restrict);
        b.Entity<CrmLead>().HasIndex(x => new { x.OwnerId, x.Stage });
        b.Entity<CrmLead>().HasIndex(x => x.BookingId);
        b.Entity<CrmLead>().HasIndex(x => x.ChannelOrderId);
        b.Entity<CrmLead>().HasIndex(x => new { x.OwnerId, x.AssignedStaffId });
        b.Entity<CrmLead>().HasIndex(x => new { x.OwnerId, x.ArchivedAt });
        b.Entity<CrmEmail>().Property(x => x.Body).HasMaxLength(8000);
        b.Entity<CrmEmail>().Property(x => x.MessageId).HasMaxLength(300);
        b.Entity<CrmEmail>().Property(x => x.InReplyTo).HasMaxLength(300);
        b.Entity<CrmEmail>().Property(x => x.ToAddress).HasMaxLength(300);
        b.Entity<CrmEmail>().Property(x => x.Subject).HasMaxLength(300);
        b.Entity<CrmEmail>().HasIndex(x => new { x.OwnerId, x.MessageId });
        b.Entity<CrmEmail>().HasIndex(x => x.LeadId);
        b.Entity<WhatsAppMessage>().Property(x => x.Charged).HasPrecision(18, 2);
        b.Entity<WhatsAppMessage>().HasIndex(x => new { x.UserId, x.At });
        // Accounts (25 Nov 2026): one book per agency, book 0 = MP4.
        b.Entity<AcctAccount>().HasIndex(x => new { x.BookId, x.Code }).IsUnique();
        b.Entity<AcctEntry>().HasIndex(x => new { x.BookId, x.SourceKey }).IsUnique();
        b.Entity<AcctEntry>().HasIndex(x => new { x.BookId, x.Currency, x.Date });
        b.Entity<AcctEntry>().HasMany(x => x.Lines).WithOne(x => x.Entry).HasForeignKey(x => x.EntryId).OnDelete(DeleteBehavior.Cascade);
        foreach (var p in new[] { "Debit", "Credit", "Taxable" }) b.Entity<AcctLine>().Property(p).HasPrecision(18, 2);
        b.Entity<AcctLine>().HasIndex(x => x.AccountCode);
        // More than one server (cluster mode).
        b.Entity<ClusterNode>().HasKey(x => x.Id);
        b.Entity<ClusterLease>().HasKey(x => x.Name);
        b.Entity<IpInfo>().HasKey(x => x.Ip);
        b.Entity<IpBlock>().HasIndex(x => new { x.Kind, x.Value });
        // File uploads: limits and storage per agency.
        b.Entity<UploadLog>().HasIndex(x => new { x.UserId, x.At });
        b.Entity<UploadLog>().HasIndex(x => x.StoredPath);
        b.Entity<UploadLog>().HasIndex(x => x.At);
        // Sales targets (26 Nov 2026): one row per owner (0 = MP4), month, kind, ref and currency.
        b.Entity<SalesTarget>(e =>
        {
            e.HasIndex(x => new { x.OwnerId, x.Month, x.Kind, x.RefId, x.Currency }).IsUnique();
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.Note).HasMaxLength(300);
            e.Property(x => x.ValueTarget).HasPrecision(18, 2);
        });
        // Staff SLA (26 Nov 2026): who an item is assigned / handed over to (latest row per agency + kind + item), and alert markers (once each).
        // Before-travel checklist (3 Dec 2026): a done item per booking.
        b.Entity<TripCheck>(e =>
        {
            e.HasIndex(x => new { x.BookingId, x.Side, x.ItemKey }).IsUnique();
            e.Property(x => x.ItemKey).HasMaxLength(40);
            e.Property(x => x.Label).HasMaxLength(200);
            e.Property(x => x.Side).HasMaxLength(10);
            e.Property(x => x.ByName).HasMaxLength(200);
            e.Property(x => x.Value).HasMaxLength(300);
            e.Property(x => x.Note).HasMaxLength(1000);
        });
        b.Entity<StaffAssignment>(e =>
        {
            e.HasIndex(x => new { x.AgencyId, x.Kind, x.ItemId });
            e.HasIndex(x => new { x.AgencyId, x.At });
            e.Property(x => x.Kind).HasMaxLength(20);
            e.Property(x => x.Reason).HasMaxLength(500);
        });
        // Deal announcements (29 Nov 2026): a seller's deal sent to its agents, and who got it (seen / clicked).
        b.Entity<Announcement>(e =>
        {
            e.HasIndex(x => new { x.SellerId, x.CreatedAt });
            e.HasIndex(x => new { x.InventoryId, x.CreatedAt });
            e.Property(x => x.Message).HasMaxLength(1000);
            e.Property(x => x.Level).HasMaxLength(20);
            e.Property(x => x.Places).HasMaxLength(500);
            e.Property(x => x.CancelReason).HasMaxLength(500);
            e.Property(x => x.Cost).HasPrecision(18, 2);
        });
        b.Entity<AnnouncementRecipient>(e =>
        {
            e.HasIndex(x => new { x.AnnouncementId, x.AgentId }).IsUnique();
            e.HasIndex(x => x.AgentId);
        });
        // Brochures (27 Nov 2026): holidays / sightseeing / activities brochures, flyers and catalogues with a share link.
        // Gift cards & vouchers (2 Dec 2026)
        b.Entity<GiftCardType>(e => e.HasIndex(x => x.IssuerId));
        b.Entity<GiftCard>(e => { e.HasIndex(x => x.Code).IsUnique(); e.HasIndex(x => x.IssuerId); e.HasIndex(x => x.HolderAgencyId); e.HasIndex(x => x.TypeId); });
        b.Entity<GiftCardUse>(e => { e.HasIndex(x => x.CardId); e.HasIndex(x => x.BookingId); });
        // Booking rewards (2 Dec 2026)
        b.Entity<RewardPool>(e => e.HasIndex(x => x.OwnerId));
        b.Entity<RewardCode>(e => { e.HasIndex(x => new { x.PoolId, x.GrantId }); e.HasIndex(x => x.GrantId); });
        b.Entity<RewardRule>(e => e.HasIndex(x => x.OwnerId));
        b.Entity<RewardGrant>(e => { e.HasIndex(x => x.Token).IsUnique(); e.HasIndex(x => x.OwnerId); e.HasIndex(x => new { x.RuleId, x.BookingId }); e.HasIndex(x => x.BookingId); e.HasIndex(x => x.Status); });
        b.Entity<MiniSite>(e =>
        {
            e.HasIndex(x => x.Slug).IsUnique(); e.HasIndex(x => x.Subdomain); e.HasIndex(x => x.CustomDomain); e.HasIndex(x => x.OwnerId);
            e.Property(x => x.Kind).HasMaxLength(10); e.Property(x => x.Template).HasMaxLength(20); e.Property(x => x.Slug).HasMaxLength(60); e.Property(x => x.Subdomain).HasMaxLength(60);
            e.Property(x => x.CustomDomain).HasMaxLength(200); e.Property(x => x.Title).HasMaxLength(120); e.Property(x => x.Tagline).HasMaxLength(200); e.Property(x => x.About).HasMaxLength(4000);
            e.Property(x => x.LogoUrl).HasMaxLength(500); e.Property(x => x.HeroImage).HasMaxLength(500); e.Property(x => x.PrimaryColor).HasMaxLength(10); e.Property(x => x.AccentColor).HasMaxLength(10);
            e.Property(x => x.ContactEmail).HasMaxLength(200); e.Property(x => x.ContactPhone).HasMaxLength(40); e.Property(x => x.WhatsApp).HasMaxLength(40);
            e.Property(x => x.VenueName).HasMaxLength(200); e.Property(x => x.VenueAddress).HasMaxLength(400); e.Property(x => x.ListingsJson).HasMaxLength(8000);
            e.Property(x => x.NoticesJson).HasMaxLength(16000); e.Property(x => x.ContentJson).HasMaxLength(20000); e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.SuspendReason).HasMaxLength(300); e.Property(x => x.PreviewKey).HasMaxLength(20); e.Property(x => x.MarkupPercent).HasPrecision(18, 2);
        });
        b.Entity<Brochure>(e =>
        {
            e.HasIndex(x => x.Token).IsUnique(); e.HasIndex(x => new { x.OwnerId, x.UpdatedAt });
            e.Property(x => x.Kind).HasMaxLength(12); e.Property(x => x.Title).HasMaxLength(200); e.Property(x => x.Subtitle).HasMaxLength(300); e.Property(x => x.Intro).HasMaxLength(2000);
            e.Property(x => x.ItemsJson).HasMaxLength(2000); e.Property(x => x.PriceMode).HasMaxLength(10); e.Property(x => x.Theme).HasMaxLength(20); e.Property(x => x.CoverImage).HasMaxLength(500);
            e.Property(x => x.Footer).HasMaxLength(500); e.Property(x => x.Token).HasMaxLength(20);
            e.Property(x => x.MarkupPercent).HasPrecision(18, 2); e.Property(x => x.MarkupAmount).HasPrecision(18, 2);
        });
        // AI Travel Planner (27 Nov 2026): trips (JSON content, long) and daily use.
        b.Entity<PlannerTrip>(e =>
        {
            e.HasIndex(x => x.Key).IsUnique(); e.HasIndex(x => new { x.OwnerId, x.Channel }); e.HasIndex(x => new { x.SiteOwnerId, x.Channel }); e.HasIndex(x => x.UpdatedAt);
            e.Property(x => x.Key).HasMaxLength(40); e.Property(x => x.Channel).HasMaxLength(10); e.Property(x => x.Title).HasMaxLength(200);
            e.Property(x => x.InputText).HasMaxLength(4000); e.Property(x => x.SettingsJson).HasMaxLength(20000); e.Property(x => x.DaysJson).HasMaxLength(400000);
            e.Property(x => x.BudgetJson).HasMaxLength(2000); e.Property(x => x.ProposalJson).HasMaxLength(500000); e.Property(x => x.Status).HasMaxLength(10);
            e.Property(x => x.ContactName).HasMaxLength(120); e.Property(x => x.ContactPhone).HasMaxLength(40); e.Property(x => x.ContactEmail).HasMaxLength(200);
            e.Property(x => x.MapsSource).HasMaxLength(20); e.Property(x => x.Ip).HasMaxLength(64);
        });
        b.Entity<PlannerUsage>(e =>
        {
            e.HasIndex(x => new { x.At, x.Kind }); e.HasIndex(x => new { x.UserId, x.At }); e.HasIndex(x => new { x.Ip, x.At });
            e.Property(x => x.Ip).HasMaxLength(64); e.Property(x => x.Channel).HasMaxLength(10); e.Property(x => x.Kind).HasMaxLength(10); e.Property(x => x.Charged).HasPrecision(18, 2);
        });
        b.Entity<StaffSlaAlert>(e => { e.HasIndex(x => new { x.AgencyId, x.Key }).IsUnique(); e.Property(x => x.Key).HasMaxLength(120); e.HasIndex(x => x.SentAt); });
        b.Entity<DataProtectionKey>().Property(x => x.Xml).HasMaxLength(20000);
        b.Entity<StoredFile>().HasIndex(x => new { x.Root, x.RelPath }).IsUnique();
        b.Entity<CrmActivity>().Property(x => x.Text).HasMaxLength(2000);
        b.Entity<CrmActivity>().HasIndex(x => x.LeadId);
        foreach (var p in new[] { "Rate", "Budget", "Spent", "Paid" }) b.Entity<AdCampaign>().Property(p).HasPrecision(18, 4);
        b.Entity<AdCampaign>().HasOne(x => x.Advertiser).WithMany().HasForeignKey(x => x.AdvertiserId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<AdCampaign>().HasIndex(x => x.Status);
        b.Entity<AdEvent>().Property(x => x.Cost).HasPrecision(18, 4);
        b.Entity<AdEvent>().HasIndex(x => new { x.CampaignId, x.Ref });
        b.Entity<AdEvent>().HasIndex(x => x.AgencyId);
        b.Entity<AdReward>().Property(x => x.Value).HasPrecision(18, 2);
        b.Entity<AdReward>().HasIndex(x => x.AgencyId);
        b.Entity<AdReward>().HasIndex(x => x.BookingId);
        b.Entity<TransferRequest>().HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<TransferRequest>().HasIndex(x => new { x.Status, x.City });
        b.Entity<TransferRequest>().HasIndex(x => x.BuyerId);
        b.Entity<TransferRequest>().Property(x => x.Km).HasPrecision(10, 1);
        b.Entity<TransferRequest>().Property(x => x.SuggestedPrice).HasPrecision(18, 2);
        b.Entity<TransferQuote>().HasOne(x => x.Request).WithMany(r => r.Quotes).HasForeignKey(x => x.RequestId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<TransferQuote>().HasOne(x => x.Supplier).WithMany().HasForeignKey(x => x.SupplierId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<TransferQuote>().HasOne(x => x.Inventory).WithMany().HasForeignKey(x => x.InventoryId).OnDelete(DeleteBehavior.Restrict);
        b.Entity<TransferQuote>().Property(x => x.Price).HasPrecision(18, 2);
        b.Entity<LookDetail>().HasIndex(x => x.Hour);
        b.Entity<LookDetail>().HasIndex(x => new { x.OwnerUserId, x.Hour });
        b.Entity<EventTicket>().HasIndex(x => x.BookingId);
        b.Entity<EventTicket>().HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Inventory>().Property(x => x.VisaJson).HasMaxLength(60000);
        b.Entity<SellerAccount>().Property(x => x.OcrKeyEncrypted).HasMaxLength(2000);
        b.Entity<PriceProvider>().Property(x => x.ConfigJson).HasMaxLength(4000);
        b.Entity<AuditLog>(e =>
        {
            e.Property(x => x.ChangesJson).HasMaxLength(16000);
            e.HasIndex(x => x.At); e.HasIndex(x => x.OwnerUserId); e.HasIndex(x => x.Owner2UserId); e.HasIndex(x => x.Action);
            e.HasIndex(x => new { x.EntityType, x.EntityId }); // a record's own history (e.g. a visa applicant's document activity)
            e.HasIndex(x => x.ActorUserId); e.HasIndex(x => x.ActorStaffId); // productivity report
        });
        b.Entity<ProductRequest>(e =>
        {
            e.Property(x => x.Title).HasMaxLength(200); e.Property(x => x.Details).HasMaxLength(3000); e.Property(x => x.Origin).HasMaxLength(200); e.Property(x => x.Destination).HasMaxLength(200);
            e.Property(x => x.FieldsJson).HasMaxLength(12000); e.Property(x => x.BudgetCurrency).HasMaxLength(3); e.Property(x => x.CloseNote).HasMaxLength(300);
            e.HasIndex(x => new { x.BuyerId, x.Status }); e.HasIndex(x => new { x.Status, x.ExpiresAt });
            e.HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Restrict);
            e.HasMany(x => x.Offers).WithOne(o => o.Request).HasForeignKey(o => o.RequestId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<ProductRequestOffer>(e =>
        {
            e.Property(x => x.Currency).HasMaxLength(3); e.Property(x => x.Note).HasMaxLength(1000); e.Property(x => x.Reason).HasMaxLength(300);
            e.HasIndex(x => new { x.RequestId, x.SupplierId }).IsUnique(); e.HasIndex(x => new { x.SupplierId, x.Status });
            e.HasOne(x => x.Supplier).WithMany().HasForeignKey(x => x.SupplierId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<Promotion>(e =>
        {
            e.HasIndex(x => x.Code).IsUnique(); e.HasIndex(x => new { x.Kind, x.Active }); e.HasIndex(x => x.CreatorId);
            e.Property(x => x.Code).HasMaxLength(20); e.Property(x => x.Title).HasMaxLength(100); e.Property(x => x.Description).HasMaxLength(500); e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.Categories).HasMaxLength(300); e.Property(x => x.SellerIds).HasMaxLength(2000); e.Property(x => x.InventoryIds).HasMaxLength(2000);
        });
        b.Entity<PromotionRedemption>(e => { e.HasIndex(x => new { x.PromotionId, x.BuyerId }); e.HasIndex(x => x.BookingId); e.Property(x => x.Currency).HasMaxLength(3); });
        b.Entity<Booking>().Property(x => x.DiscountLabel).HasMaxLength(150);
        b.Entity<Booking>().Property(x => x.BuyerFxCurrency).HasMaxLength(3);
        b.Entity<Booking>().Property(x => x.BuyerFxRate).HasPrecision(18, 8);
        b.Entity<AgencyCustomer>(e =>
        {
            e.HasIndex(x => new { x.AgencyId, x.Phone }); e.HasIndex(x => new { x.AgencyId, x.Email });
            e.Property(x => x.Name).HasMaxLength(120); e.Property(x => x.Phone).HasMaxLength(20); e.Property(x => x.Email).HasMaxLength(200);
            e.Property(x => x.TravellersJson).HasMaxLength(4000); e.Property(x => x.Notes).HasMaxLength(1000); e.Property(x => x.Source).HasMaxLength(20);
        });
        b.Entity<Booking>().Property(x => x.CustomerEmail).HasMaxLength(200);
        b.Entity<AiUsage>(e => { e.Property(x => x.Feature).HasMaxLength(30); e.Property(x => x.Provider).HasMaxLength(20); e.Property(x => x.Model).HasMaxLength(60); e.Property(x => x.Error).HasMaxLength(300); e.Property(x => x.PaidWith).HasMaxLength(10); e.HasIndex(x => new { x.Feature, x.At }); e.HasIndex(x => new { x.UserId, x.At }); e.HasIndex(x => new { x.UserId, x.PaidWith, x.At }); });
        b.Entity<ProductRequestMessage>(e => { e.Property(x => x.Body).HasMaxLength(2000); e.Property(x => x.SenderName).HasMaxLength(120); e.HasIndex(x => x.OfferId); });
        b.Entity<ProductRequestPref>(e => { e.HasKey(x => x.UserId); e.Property(x => x.Categories).HasMaxLength(300); e.Property(x => x.Places).HasMaxLength(1000); });
        b.Entity<StaffMember>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique(); e.HasIndex(x => x.Phone); e.HasIndex(x => x.AgencyId);
            e.Property(x => x.Name).HasMaxLength(80); e.Property(x => x.Email).HasMaxLength(200); e.Property(x => x.Phone).HasMaxLength(20); e.Property(x => x.Note).HasMaxLength(200);
            e.HasOne(x => x.Agency).WithMany().HasForeignKey(x => x.AgencyId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<AlertRule>(e => e.HasIndex(x => x.EventKey).IsUnique());
        b.Entity<SubscriptionPeriod>(e => e.HasIndex(x => new { x.UserId, x.Kind }));
        b.Entity<PlatformFee>(e =>
        {
            e.HasIndex(x => x.BookingId).IsUnique(); // one fee per sale
            e.HasIndex(x => new { x.SellerId, x.Status });
            e.Property(x => x.FxRate).HasPrecision(18, 6);
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Bill).WithMany().HasForeignKey(x => x.BillId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<SupplierTrust>(e =>
        {
            e.HasKey(x => x.UserId);
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Memberships).HasMaxLength(1000);
            e.Property(x => x.AdminNote).HasMaxLength(1000);
            e.Property(x => x.HoldReason).HasMaxLength(1000);
            e.Property(x => x.Rating).HasPrecision(4, 2);
        });
        b.Entity<SupplierDocument>(e => e.HasIndex(x => x.UserId));
        b.Entity<SlaBreach>(e => { e.HasIndex(x => new { x.SellerId, x.CreatedAt }); e.HasIndex(x => new { x.BookingId, x.Kind }); e.Property(x => x.Detail).HasMaxLength(1000); });
        b.Entity<Penalty>(e => { e.HasIndex(x => new { x.SellerId, x.Status }); e.Property(x => x.Reason).HasMaxLength(1000); e.Property(x => x.CancelNote).HasMaxLength(1000); });
        b.Entity<Complaint>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique(); e.HasIndex(x => x.Status); e.HasIndex(x => x.BookingId);
            e.HasOne(x => x.RaisedBy).WithMany().HasForeignKey(x => x.RaisedById).OnDelete(DeleteBehavior.Restrict);
            e.Property(x => x.Description).HasMaxLength(4000); e.Property(x => x.Resolution).HasMaxLength(4000);
        });
        b.Entity<ChatMessage>(e => { e.HasIndex(x => new { x.ThreadKind, x.ThreadId, x.Id }); e.Property(x => x.Body).HasMaxLength(4000); });
        b.Entity<ChatRead>(e => e.HasIndex(x => new { x.UserId, x.ThreadKind, x.ThreadId }).IsUnique());
        b.Entity<ManualBooking>(e =>
        {
            e.HasIndex(x => new { x.BuyerId, x.Id }); e.HasIndex(x => x.OurReference).IsUnique();
            e.HasOne(x => x.Buyer).WithMany().HasForeignKey(x => x.BuyerId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.Travellers).HasMaxLength(2000); e.Property(x => x.Notes).HasMaxLength(2000);
        });
        b.Entity<Booking>().Property(x => x.OfflineNote).HasMaxLength(1000);
        b.Entity<VisaApplication>(e =>
        {
            e.HasIndex(x => x.BookingId); e.HasIndex(x => new { x.Status, x.ExpectedBy });
            e.HasOne(x => x.Booking).WithMany().HasForeignKey(x => x.BookingId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Documents).WithOne().HasForeignKey(x => x.ApplicationId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Events).WithOne().HasForeignKey(x => x.ApplicationId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<TravellerDocument>(e => { e.HasIndex(x => new { x.BookingId, x.TravellerIndex }); });
        b.Entity<OcrScan>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.CreatedAt });
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<AutoRenewal>(e =>
        {
            e.HasIndex(x => x.GatewaySubscriptionId).IsUnique(); e.HasIndex(x => new { x.UserId, x.Status });
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<BookingChange>(e =>
        {
            e.HasIndex(x => x.BookingId); e.HasIndex(x => new { x.Status, x.RespondBy });
            e.Property(x => x.Note).HasMaxLength(1000); e.Property(x => x.ResponseNote).HasMaxLength(1000);
        });
        b.Entity<TravellerReview>(e => { e.HasIndex(x => x.ChannelOrderId).IsUnique(); e.HasIndex(x => x.OwnerId); e.HasIndex(x => x.SupplierId); e.Property(x => x.Comment).HasMaxLength(1000); e.Property(x => x.Name).HasMaxLength(120); });
        b.Entity<ChannelOrder>().HasIndex(x => x.ReviewToken).IsUnique();
        b.Entity<ChannelOrder>().Property(x => x.ReviewToken).HasMaxLength(64);
        b.Entity<SupplierRating>(e => { e.HasIndex(x => x.BookingId).IsUnique(); e.HasIndex(x => x.SellerId); e.Property(x => x.Comment).HasMaxLength(1000); });
        b.Entity<Booking>().Property(x => x.RefundDisputeNote).HasMaxLength(1000);
        b.Entity<Inventory>().Property(x => x.TrustHoldReason).HasMaxLength(1000);
        b.Entity<LookStat>(e =>
        {
            e.HasIndex(x => new { x.Day, x.Kind, x.ActorKey }).IsUnique();
            e.HasIndex(x => new { x.OwnerUserId, x.Day });
        });
        b.Entity<PortalBalanceEntry>(e =>
        {
            e.HasIndex(x => new { x.PortalCustomerId, x.Id });
            e.HasOne(x => x.PortalCustomer).WithMany().HasForeignKey(x => x.PortalCustomerId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<PlatformBill>(e =>
        {
            e.HasIndex(x => new { x.SellerId, x.Month });
            e.HasIndex(x => x.Number).IsUnique();
            e.HasOne(x => x.Seller).WithMany().HasForeignKey(x => x.SellerId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<SellerGateway>(e =>
        {
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.SecretEncrypted).HasMaxLength(2000);
            e.Property(x => x.WebhookSecretEncrypted).HasMaxLength(2000);
            e.Property(x => x.LastError).HasMaxLength(1000);
        });
        b.Entity<Booking>(e => { e.Property(x => x.PaymentLink).HasMaxLength(1000); e.Property(x => x.CounterNote).HasMaxLength(1000); });
        b.Entity<Booking>(e =>
        {
            e.Property(x => x.ServiceDetails).HasMaxLength(1000);
            e.Property(x => x.CancelReason).HasMaxLength(1000);
            e.Property(x => x.AttachmentUrl).HasMaxLength(1000);
        });
        b.Entity<Payment>().Property(x => x.FailureReason).HasMaxLength(1000);
        b.Entity<Connection>().Property(x => x.RequestMessage).HasMaxLength(2000);
        b.Entity<Connection>().Property(x => x.TermsJson).HasMaxLength(2000);
        b.Entity<LedgerEntry>().Property(x => x.Note).HasMaxLength(1000);
        b.Entity<PlanRequest>(e => { e.Property(x => x.Note).HasMaxLength(1000); e.Property(x => x.AdminNote).HasMaxLength(1000); });
        b.Entity<SiteSetting>().Property(x => x.Value).HasMaxLength(4000);
        b.Entity<MarketPriceQuote>().Property(x => x.Error).HasMaxLength(1000);
        b.Entity<PriceProvider>(e => { e.Property(x => x.UrlTemplate).HasMaxLength(2000); e.Property(x => x.PricePath).HasMaxLength(1000); e.Property(x => x.CarrierPath).HasMaxLength(1000); e.Property(x => x.LinkPath).HasMaxLength(1000); });
        b.Entity<ServiceUsage>().Property(x => x.Description).HasMaxLength(1000);
        b.Entity<Portal>(e => { e.Property(x => x.About).HasMaxLength(4000); e.Property(x => x.LogoUrl).HasMaxLength(1000); });
        b.Entity<ChannelOrder>(e =>
        {
            e.Property(x => x.TravellersJson).HasMaxLength(8000);
            e.Property(x => x.Notes).HasMaxLength(2000);
            e.Property(x => x.CancelReason).HasMaxLength(1000);
        });
        b.Entity<TicketListing>(e => { e.Property(x => x.Notes).HasMaxLength(2000); e.Property(x => x.ReviewNote).HasMaxLength(1000); e.Property(x => x.SellerIdType).HasMaxLength(40); e.Property(x => x.SellerIdNumber).HasMaxLength(60); });
        b.Entity<ListingStat>(e => { e.HasKey(x => new { x.InventoryId, x.Day }); e.HasIndex(x => x.Day); });
        b.Entity<TourProgress>(e => { e.HasKey(x => new { x.UserId, x.StaffId, x.TourId }); e.Property(x => x.TourId).HasMaxLength(60); e.Property(x => x.Status).HasMaxLength(20); e.HasIndex(x => x.TourId); });
        b.Entity<KbArticle>(e =>
        {
            e.HasIndex(x => x.Source).IsUnique(); e.Property(x => x.Kind).HasMaxLength(10); e.Property(x => x.Title).HasMaxLength(300); e.Property(x => x.Body).HasMaxLength(12000);
            e.Property(x => x.Audience).HasMaxLength(10); e.Property(x => x.Source).HasMaxLength(120); e.Property(x => x.Keywords).HasMaxLength(500); e.Property(x => x.Hash).HasMaxLength(64); e.Property(x => x.UpdatedBy).HasMaxLength(200);
        });
        b.Entity<KbChunk>(e => { e.HasIndex(x => x.ArticleId); e.Property(x => x.Text).HasMaxLength(2000); });
        b.Entity<KbQuestion>(e =>
        {
            e.HasIndex(x => x.At); e.HasIndex(x => new { x.Channel, x.At }); e.Property(x => x.Channel).HasMaxLength(20); e.Property(x => x.Question).HasMaxLength(1000);
            e.Property(x => x.Answer).HasMaxLength(4000); e.Property(x => x.Sources).HasMaxLength(500); e.Property(x => x.Ip).HasMaxLength(64);
        });
        b.Entity<Translation>(e =>
        {
            e.HasIndex(x => new { x.Lang, x.Kind, x.Hash }).IsUnique(); e.HasIndex(x => new { x.Lang, x.Status });
            e.Property(x => x.Lang).HasMaxLength(8); e.Property(x => x.Kind).HasMaxLength(10); e.Property(x => x.Hash).HasMaxLength(64);
            e.Property(x => x.Source).HasMaxLength(4000); e.Property(x => x.Text).HasMaxLength(4000); e.Property(x => x.Status).HasMaxLength(10); e.Property(x => x.UpdatedBy).HasMaxLength(200);
        });
        b.Entity<MailDigestItem>(e =>
        {
            e.HasIndex(x => new { x.SentAt, x.To }); e.Property(x => x.To).HasMaxLength(200); e.Property(x => x.Kind).HasMaxLength(80);
            e.Property(x => x.Title).HasMaxLength(300); e.Property(x => x.Message).HasMaxLength(2000); e.Property(x => x.Link).HasMaxLength(500);
        });
        b.Entity<AgencyMailAccount>(e =>
        {
            e.HasKey(x => x.UserId);
            e.Property(x => x.Host).HasMaxLength(200); e.Property(x => x.Username).HasMaxLength(200); e.Property(x => x.PasswordProtected).HasMaxLength(2000);
            e.Property(x => x.FromAddress).HasMaxLength(200); e.Property(x => x.FromName).HasMaxLength(120); e.Property(x => x.LastError).HasMaxLength(600);
        });
        b.Entity<TicketReport>(e =>
        {
            e.HasIndex(x => x.Status); e.HasIndex(x => x.Reference).IsUnique();
            e.HasOne(x => x.Listing).WithMany().HasForeignKey(x => x.ListingId).OnDelete(DeleteBehavior.SetNull);
            e.Property(x => x.Reference).HasMaxLength(20); e.Property(x => x.EventName).HasMaxLength(300); e.Property(x => x.Reason).HasMaxLength(60);
            e.Property(x => x.Details).HasMaxLength(3000); e.Property(x => x.ReporterName).HasMaxLength(120); e.Property(x => x.ReporterEmail).HasMaxLength(200);
            e.Property(x => x.Organisation).HasMaxLength(200); e.Property(x => x.Status).HasMaxLength(20); e.Property(x => x.AdminNote).HasMaxLength(1000);
            e.Property(x => x.DecidedBy).HasMaxLength(200); e.Property(x => x.Ip).HasMaxLength(64);
        });
        b.Entity<TicketSale>(e => { e.Property(x => x.DisputeReason).HasMaxLength(2000); e.Property(x => x.ResolutionNote).HasMaxLength(2000); });
        b.Entity<FlightEnquiry>(e =>
        {
            e.Property(x => x.OfferJson).HasMaxLength(4000);
            e.Property(x => x.TravellersJson).HasMaxLength(8000);
            e.Property(x => x.Notes).HasMaxLength(2000);
            e.Property(x => x.AdminNote).HasMaxLength(2000);
        });
    }
}
