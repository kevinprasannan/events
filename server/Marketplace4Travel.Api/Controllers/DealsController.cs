using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Lowest-fare deals with the market price comparison.</summary>
[ApiController]
[Route("api/deals")]
public class DealsController(DealService deals) : ControllerBase
{
    /// <summary>For the public website. Respects the admin's public mode (off / savings only / with prices).</summary>
    [AllowAnonymous]
    [HttpGet("public")]
    public Task<PublicDealsDto> Public([FromQuery] string? market, [FromQuery] InventoryCategory? category, [FromQuery] int take = 8) =>
        deals.PublicDealsAsync(market, category, Math.Clamp(take, 1, 24));

    /// <summary>For logged-in agents: featured listings and the cheapest offer per route, priced for them.</summary>
    [Authorize]
    [HttpGet]
    public Task<List<MarketItemDto>> Portal([FromQuery] InventoryCategory? category, [FromQuery] int take = 8) =>
        deals.PortalDealsAsync(User.UserId(), category, Math.Clamp(take, 1, 24));
}

/// <summary>The seller's price-service account: billing method, wallet, pay-later bill, subscription, statement.</summary>
[ApiController]
[Authorize]
[Route("api/price-service")]
public class PriceServiceController(AppDbContext db, ServiceBilling billing) : ControllerBase
{
    [HttpGet]
    public async Task<PriceServiceDto> Get()
    {
        var me = User.UserId();
        var s = await billing.GetSettingsAsync();
        var a = await billing.AccountAsync(me);
        await db.SaveChangesAsync();
        var plan = await db.Users.Where(u => u.Id == me).Select(u => u.Plan).FirstAsync();
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var month = await db.ServiceUsages.Where(u => u.UserId == me && u.CreatedAt >= monthStart).ToListAsync();
        var recent = await db.ServiceUsages.Where(u => u.UserId == me).OrderByDescending(u => u.Id).Take(50).ToListAsync();
        return new PriceServiceDto(s, a.Method, a.WalletBalance, await billing.OutstandingAsync(me), ServiceBilling.LimitOf(a, s),
            a.SubscriptionUntil, ServiceBilling.SubscriptionActive(a) ? await billing.SubscriptionChecksUsedAsync(a) : 0,
            s.PlanFreeChecks.GetValueOrDefault(plan), await billing.PlanChecksUsedAsync(me), a.AutoChecks,
            month.Count(u => u.Kind is UsageKind.AutoCheck or UsageKind.ManualCheck), month.Where(u => u.Amount > 0).Sum(u => u.Amount),
            recent.Select(UsageDto.From).ToList());
    }

    [HttpPut("method")]
    public async Task<IActionResult> Method(SetMethodRequest req)
    {
        await billing.SetMethodAsync(User.UserId(), req.Method);
        return Ok(new { message = "Payment method updated." });
    }

    [HttpPut("auto-checks")]
    public async Task<IActionResult> AutoChecks(AutoChecksRequest req)
    {
        var a = await billing.AccountAsync(User.UserId());
        a.AutoChecks = req.Enabled;
        await db.SaveChangesAsync();
        return Ok(new { message = req.Enabled ? "Automatic checks are on." : "Automatic checks are off." });
    }

    [HttpPost("subscribe")]
    public async Task<IActionResult> Subscribe(PayWithRequest req)
    {
        var until = await billing.BuySubscriptionAsync(User.UserId(), req.PayWith);
        return Ok(new { message = $"Subscribed until {until:dd MMM yyyy}." });
    }
}

/// <summary>Admin controls for deals, price APIs and seller billing.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/deals")]
public class AdminDealsController(AppDbContext db, DealSettings settings, MarketPriceService prices, ServiceBilling billing) : ControllerBase
{
    // ---------- Deal settings ----------

    [HttpGet("settings")]
    public async Task<IActionResult> Get()
    {
        var s = await settings.GetAsync();
        var providers = await db.PriceProviders.AsNoTracking().OrderBy(p => p.Id).ToListAsync();
        return Ok(new
        {
            settings = s,
            providers = providers.Select(p => new { p.Id, p.Name, p.Kind, usable = prices.Usable(p), categories = prices.CategoriesOf(p) }),
            apiCategories = await prices.ApiCapableAsync(),
            callsToday = await prices.CallsTodayAsync(),
        });
    }

    [HttpPut("settings")]
    public async Task<IActionResult> Save(DealSettingsDto s)
    {
        var before = await prices.EffectiveProvidersAsync();
        await settings.SaveAsync(s, await prices.ApiCapableAsync());
        await prices.ResetChecksIfChangedAsync(before);
        return Ok(new { message = "Deal settings saved." });
    }

    [HttpGet("quotes")]
    public async Task<List<MarketQuoteDto>> Quotes()
    {
        var list = await db.MarketPriceQuotes.AsNoTracking().OrderByDescending(q => q.FetchedAt).Take(200).ToListAsync();
        return list.Select(MarketQuoteDto.From).ToList();
    }

    [HttpPost("refresh")]
    public async Task<IActionResult> Refresh(CancellationToken ct)
    {
        if ((await prices.ActiveProvidersAsync()).Count == 0) throw new AppException("No price API is active. Set one up under Price APIs.");
        var n = await prices.RefreshDueAsync(50, ct, TimeSpan.FromSeconds(90));
        return Ok(new { message = n == 0 ? "Nothing due: every advertised listing was checked recently with the current API (or its seller has no credit)." : $"Ran {n} price check(s). Any still due are done by the background job (every 20 minutes)." });
    }

    [HttpDelete("quotes/{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        var q = await db.MarketPriceQuotes.FindAsync(id) ?? throw new AppException("Not found", 404);
        db.MarketPriceQuotes.Remove(q);
        await db.SaveChangesAsync();
        return NoContent();
    }

    // ---------- Price APIs ----------

    private PriceProviderDto ToDto(PriceProvider p)
    {
        var today = DateTime.UtcNow.ToString("yyyyMMdd"); var month = DateTime.UtcNow.ToString("yyyyMM");
        return new PriceProviderDto(p.Id, p.Name, p.Kind, p.IsActive, prices.Usable(p), p.ApiKeyHint, p.CostPerCall, p.FreeCallsPerMonth, p.Label,
            prices.CategoriesOf(p).ToList(), p.UrlTemplate, p.PricePath, p.CarrierPath, p.LinkPath, p.AuthHeader,
            p.CallsDay == today ? p.CallsToday : 0, p.CallsMonthKey == month ? p.CallsMonth : 0,
            p.Kind is "Stsnp" or "StsnpHotel" ? MarketPriceService.StsnpOf(p) : null);
    }

    [HttpGet("providers")]
    public async Task<List<PriceProviderDto>> Providers() =>
        (await db.PriceProviders.AsNoTracking().OrderBy(p => p.Id).ToListAsync()).Select(ToDto).ToList();

    private void Apply(PriceProvider p, PriceProviderRequest r)
    {
        if (string.IsNullOrWhiteSpace(r.Name)) throw new AppException("Give the API a name.");
        if (!MarketPriceService.Kinds.Contains(r.Kind)) throw new AppException("Unknown API type.");
        if (r.CostPerCall < 0 || r.FreeCallsPerMonth < 0) throw new AppException("Cost and free calls can't be negative.");
        if (r.Kind is "Stsnp" or "StsnpHotel")
        {
            // An older screen (or a quick on/off save) may leave the login out: keep the one already stored.
            var c = r.Stsnp ?? (string.IsNullOrWhiteSpace(p.ConfigJson) ? null : MarketPriceService.StsnpOf(p)) ?? throw new AppException("Enter the STSNP login details.");
            if (string.IsNullOrWhiteSpace(c.LoginUrl) || !Uri.TryCreate(c.LoginUrl.Trim(), UriKind.Absolute, out var lu) || lu.Scheme is not ("https" or "http")) throw new AppException("Enter the STSNP login URL (https://...).");
            if (string.IsNullOrWhiteSpace(c.Username)) throw new AppException("Enter the STSNP user name.");
            if (string.IsNullOrWhiteSpace(r.ApiKey) && string.IsNullOrEmpty(p.ApiKeyEncrypted)) throw new AppException("Enter the STSNP password.");
            if (!string.IsNullOrWhiteSpace(c.LoginBody) && (!c.LoginBody.Contains("{username}") || !c.LoginBody.Contains("{password}"))) throw new AppException("The login body needs {username} and {password}.");
            if (p.Id > 0) MarketPriceService.ForgetStsnpToken(p.Id);
            p.ConfigJson = Json.Serialize(new StsnpConfig(c.LoginUrl.Trim(), c.Username.Trim(), string.IsNullOrWhiteSpace(c.LoginBody) ? null : c.LoginBody.Trim(), string.IsNullOrWhiteSpace(c.TokenPath) ? null : c.TokenPath.Trim(),
                string.IsNullOrWhiteSpace(c.AgentId) ? "web-guest" : c.AgentId.Trim(), c.TenantId?.Trim(), c.Module?.Trim(), string.IsNullOrWhiteSpace(c.Cabin) ? "E" : c.Cabin.Trim()));
        }
        if (r.Kind == "Custom")
        {
            if (string.IsNullOrWhiteSpace(r.UrlTemplate) || !r.UrlTemplate.Trim().StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                throw new AppException("Enter the API URL (it must start with https://).");
            if (string.IsNullOrWhiteSpace(r.PricePath)) throw new AppException("Enter where the price is in the response, e.g. data[0].price.");
            if (r.Categories == null || r.Categories.Count == 0) throw new AppException("Pick the products this API prices.");
        }
        p.Name = r.Name.Trim(); p.Kind = r.Kind; p.IsActive = r.IsActive; p.CostPerCall = r.CostPerCall; p.FreeCallsPerMonth = r.FreeCallsPerMonth;
        p.Label = string.IsNullOrWhiteSpace(r.Label) ? null : r.Label.Trim();
        p.Categories = r.Categories is { Count: > 0 } ? $",{string.Join(',', r.Categories.Distinct())}," : p.Categories;
        p.UrlTemplate = string.IsNullOrWhiteSpace(r.UrlTemplate) && r.Kind is "Stsnp" or "StsnpHotel" ? (r.Kind == "Stsnp" ? MarketPriceService.StsnpDefaultUrl : MarketPriceService.StsnpHotelDefaultUrl) : r.UrlTemplate?.Trim(); p.PricePath = r.PricePath?.Trim(); p.CarrierPath = r.CarrierPath?.Trim(); p.LinkPath = r.LinkPath?.Trim();
        p.AuthHeader = string.IsNullOrWhiteSpace(r.AuthHeader) ? null : r.AuthHeader.Trim();
        if (r.ClearKey) { p.ApiKeyEncrypted = null; p.ApiKeyHint = null; }
        if (!string.IsNullOrWhiteSpace(r.ApiKey))
        {
            var key = r.ApiKey.Trim();
            p.ApiKeyEncrypted = prices.Protect(key);
            p.ApiKeyHint = r.Kind is "Stsnp" or "StsnpHotel" ? "password saved" : key.Length > 4 ? "…" + key[^4..] : "set";
        }
    }

    [HttpPost("providers")]
    public async Task<PriceProviderDto> AddProvider(PriceProviderRequest r)
    {
        var before = await prices.EffectiveProvidersAsync();
        var p = new PriceProvider();
        Apply(p, r);
        db.PriceProviders.Add(p);
        await db.SaveChangesAsync();
        await prices.ResetChecksIfChangedAsync(before);
        return ToDto(p);
    }

    [HttpPut("providers/{id:int}")]
    public async Task<PriceProviderDto> UpdateProvider(int id, PriceProviderRequest r)
    {
        var before = await prices.EffectiveProvidersAsync();
        var p = await db.PriceProviders.FindAsync(id) ?? throw new AppException("Not found", 404);
        Apply(p, r);
        await db.SaveChangesAsync();
        await prices.ResetChecksIfChangedAsync(before);
        return ToDto(p);
    }

    [HttpDelete("providers/{id:int}")]
    public async Task<IActionResult> DeleteProvider(int id)
    {
        var p = await db.PriceProviders.FindAsync(id) ?? throw new AppException("Not found", 404);
        var before = await prices.EffectiveProvidersAsync();
        db.PriceProviders.Remove(p);
        await db.SaveChangesAsync();
        await prices.ResetChecksIfChangedAsync(before);
        return NoContent();
    }

    /// <summary>Try an API on one listing and see the parsed price and the raw answer (not cached, not charged).</summary>
    [HttpPost("providers/{id:int}/test")]
    public async Task<IActionResult> TestProvider(int id, ProviderTestRequest r, CancellationToken ct)
    {
        var p = await db.PriceProviders.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id) ?? throw new AppException("Not found", 404);
        var inv = await db.Inventories.AsNoTracking().Include(i => i.Seller).FirstOrDefaultAsync(i => i.Id == r.InventoryId) ?? throw new AppException("Listing not found.", 404);
        return Ok(await prices.TestAsync(p, inv, inv.Seller.MarketCode, ct));
    }

    /// <summary>Listings an admin can test an API against.</summary>
    [HttpGet("test-listings")]
    public async Task<IActionResult> TestListings() => Ok(await db.Inventories.AsNoTracking()
        .Where(i => i.Status == InventoryStatus.Active && i.SourceInventoryId == null)
        .OrderBy(i => i.Category).ThenBy(i => i.Title)
        .Select(i => new { i.Id, i.Title, i.Category }).Take(300).ToListAsync());

    // ---------- Seller billing ----------

    [HttpGet("billing")]
    public Task<BillingSettingsDto> Billing() => billing.GetSettingsAsync();

    [HttpPut("billing")]
    public async Task<IActionResult> SaveBilling(BillingSettingsDto s)
    {
        await billing.SaveSettingsAsync(s);
        return Ok(new { message = "Billing settings saved." });
    }

    [HttpGet("accounts")]
    public async Task<List<SellerAccountRow>> Accounts()
    {
        var s = await billing.GetSettingsAsync();
        var monthStart = new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1, 0, 0, 0, DateTimeKind.Utc);
        var accounts = await db.SellerAccounts.AsNoTracking().Include(a => a.User).ToListAsync();
        var usage = await db.ServiceUsages.AsNoTracking().Select(u => new { u.UserId, u.Kind, u.Amount, u.Method, u.Settled, u.CreatedAt }).ToListAsync();
        return accounts.Select(a =>
        {
            var mine = usage.Where(u => u.UserId == a.UserId).ToList();
            return new SellerAccountRow(a.UserId, a.User.AgencyName, a.User.Plan, a.Method, a.WalletBalance,
                mine.Where(u => u.Method == BillingMethod.PayLater && !u.Settled).Sum(u => u.Amount), ServiceBilling.LimitOf(a, s), a.SubscriptionUntil,
                mine.Count(u => u.CreatedAt >= monthStart && u.Kind is UsageKind.AutoCheck or UsageKind.ManualCheck),
                mine.Where(u => u.CreatedAt >= monthStart && u.Amount > 0).Sum(u => u.Amount), mine.Where(u => u.Amount > 0).Sum(u => u.Amount));
        }).OrderByDescending(r => r.SpentThisMonth).ThenBy(r => r.AgencyName).ToList();
    }

    [HttpGet("accounts/{userId:int}/usage")]
    public async Task<List<UsageDto>> AccountUsage(int userId) =>
        (await db.ServiceUsages.AsNoTracking().Where(u => u.UserId == userId).OrderByDescending(u => u.Id).Take(200).ToListAsync()).Select(UsageDto.From).ToList();

    /// <summary>Credit/debit a seller's wallet and/or set their own pay-later limit.</summary>
    [HttpPost("accounts/{userId:int}/adjust")]
    public async Task<IActionResult> Adjust(int userId, AdjustRequest r)
    {
        if (!await db.Users.AnyAsync(u => u.Id == userId)) throw new AppException("Not found", 404);
        if (r.Amount != 0) await billing.AdjustAsync(userId, r.Amount, r.Note ?? "");
        if (r.PayLaterLimit.HasValue || r.ClearLimit)
        {
            if (r.PayLaterLimit < 0) throw new AppException("The limit can't be negative.");
            var a = await billing.AccountAsync(userId);
            a.PayLaterLimit = r.ClearLimit ? null : r.PayLaterLimit;
            await db.SaveChangesAsync();
        }
        return Ok(new { message = "Seller account updated." });
    }
}
