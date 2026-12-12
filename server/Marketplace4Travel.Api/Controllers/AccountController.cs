using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/account")]
public class AccountController(AppDbContext db, NotificationService notify, TokenService tokens) : ControllerBase
{
    private async Task<User> Me() => await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);

    [HttpPut("profile")]
    public async Task<ActionResult<UserDto>> UpdateProfile(UpdateProfileRequest req)
    {
        var u = await Me();
        var phone = AuthController.NormalizePhone(req.Phone);
        if (phone.Length < 8) throw new AppException("Enter a valid mobile number.");
        if (phone != u.Phone) User.BlockWhenSwitched("change the agency's mobile number");
        if (phone != u.Phone && await db.Users.AnyAsync(x => x.Phone == phone && x.Id != u.Id))
            throw new AppException("This mobile number is used by another account.");

        u.Title = req.Title;
        u.FirstName = req.FirstName.Trim();
        u.LastName = req.LastName?.Trim() ?? "";
        u.AgencyName = req.AgencyName.Trim();
        u.Phone = phone;
        u.City = req.City?.Trim() ?? "";
        u.Country = req.Country?.Trim() ?? "";
        u.Address = req.Address?.Trim();
        u.GstNumber = req.GstNumber?.Trim();
        u.About = req.About?.Trim();
        if (req.BusinessType is { } bt && Enum.IsDefined(bt)) u.BusinessType = bt;
        await db.SaveChangesAsync();
        return UserDto.From(u);
    }

    [HttpPut("password")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> ChangePassword(ChangePasswordRequest req)
    {
        var u = await Me();
        if (!BCrypt.Net.BCrypt.Verify(req.CurrentPassword, u.PasswordHash)) throw new AppException("Current password is incorrect.");
        PasswordRules.Check(req.NewPassword, u.Email, u.Phone);
        u.PasswordHash = BCrypt.Net.BCrypt.HashPassword(req.NewPassword); SessionCheck.Forget(HttpContext, u.Id);
        await db.SaveChangesAsync();
        // A new sign-in for this browser; every other session ends (the token fingerprint changed).
        return Ok(new { message = "Password changed. You have been signed out everywhere else.", token = tokens.Create(u) });
    }

    [HttpGet("currency")]
    public async Task<ActionResult<CurrencySettingsDto>> Currency([FromServices] RoeService roe)
    {
        var u = await Me();
        var own = (await db.UserFxRates.Where(r => r.UserId == u.Id).OrderBy(r => r.Currency).ToListAsync()).Select(r => new FxRateDto(r.Currency, r.Rate, "own")).ToList();
        // Prices are shown in my display currency, else my market's currency (an AED agency sees INR prices as ≈ AED).
        var display = u.DisplayCurrency ?? await db.Markets.AsNoTracking().Where(m => m.Code == u.MarketCode).Select(m => m.Currency).FirstOrDefaultAsync();
        var platform = display == null ? [] : (await roe.RatesIntoAsync(display, u.Id)).Select(x => new FxRateDto(x.Currency, x.Quote.Rate, x.Quote.Source)).ToList();
        var used = u.UseOwnRoe ? own : platform;
        var s = await roe.SettingsAsync();
        var asOf = (await roe.MarketAsync()).Values.Select(v => (DateTime?)v.Day).Max();
        return new CurrencySettingsDto(u.MarketCode, Currencies.Split(u.TradeCurrencies), u.DisplayCurrency, used, display, u.UseOwnRoe, own, platform, s.Disclaimer, asOf);
    }

    /// <summary>
    /// Trade currencies (what this agent sells in) and display currency + own exchange rates (ROE),
    /// used only to show other sellers' prices converted. Payment is always in the seller's currency.
    /// </summary>
    [HttpPut("currency")]
    public async Task<ActionResult<CurrencySettingsDto>> SetCurrency(CurrencySettingsUpdate req)
    {
        var u = await Me();
        var trade = req.TradeCurrencies.Select(c => c.Trim().ToUpperInvariant()).Where(c => c.Length == 3).Distinct().ToList();
        if (trade.Count == 0) throw new AppException("Pick at least one currency you sell in.");
        u.TradeCurrencies = string.Join(",", trade);
        u.DisplayCurrency = string.IsNullOrWhiteSpace(req.DisplayCurrency) ? null : req.DisplayCurrency.Trim().ToUpperInvariant();
        // Older clients send only their own rates: saving rates then means "use my own ROE".
        u.UseOwnRoe = req.UseOwnRoe ?? (req.Rates?.Any(r => r.Rate > 0) ?? false);

        var existing = await db.UserFxRates.Where(r => r.UserId == u.Id).ToListAsync();
        db.UserFxRates.RemoveRange(existing);
        await db.SaveChangesAsync();
        var seen = new HashSet<string>();
        foreach (var r in (req.Rates ?? new()).Where(r => r.Rate > 0 && r.Currency.Trim().Length == 3))
        {
            var cur = r.Currency.Trim().ToUpperInvariant();
            if (cur == u.DisplayCurrency || !seen.Add(cur)) continue;
            db.UserFxRates.Add(new UserFxRate { UserId = u.Id, Currency = cur, Rate = r.Rate });
        }
        await db.SaveChangesAsync();
        return await Currency(HttpContext.RequestServices.GetRequiredService<RoeService>());
    }

    [HttpGet("referrals")]
    public async Task<ActionResult<List<AgentSummary>>> Referrals()
    {
        var id = User.UserId();
        var list = await db.Users.Where(u => u.ReferredById == id).OrderByDescending(u => u.CreatedAt).ToListAsync();
        return list.Select(AgentSummary.From).ToList();
    }

    // ---------- Plans ----------

    [AllowAnonymous]
    [HttpGet("/api/plans")]
    public async Task<ActionResult<List<PlanDto>>> Plans()
    {
        var prices = await db.PlanPrices.ToDictionaryAsync(p => p.Tier);
        return PlanCatalog.All.Select(p => p with { PricePerYear = prices.GetValueOrDefault(p.Tier)?.AmountPerYear ?? 0, PricePerMonth = prices.GetValueOrDefault(p.Tier)?.AmountPerMonth ?? 0 }).ToList();
    }

    [HttpGet("plan-requests")]
    public async Task<ActionResult<List<PlanRequestDto>>> MyPlanRequests()
    {
        var id = User.UserId();
        var list = await db.PlanRequests.Include(r => r.User).Where(r => r.UserId == id)
            .OrderByDescending(r => r.Id).ToListAsync();
        return list.Select(PlanRequestDto.From).ToList();
    }

    [HttpPost("plan-requests")]
    public async Task<ActionResult<PlanRequestDto>> RequestPlan(PlanUpgradeRequest req)
    {
        var u = await Me();
        if (req.RequestedPlan == u.Plan) throw new AppException("You are already on this plan.");
        if (req.Cycle == BillingCycle.Monthly && req.RequestedPlan != PlanTier.Basic &&
            await db.PlanPrices.Where(p => p.Tier == req.RequestedPlan).Select(p => p.AmountPerMonth).FirstOrDefaultAsync() <= 0)
            throw new AppException("This plan is sold yearly only.");
        if (await db.PlanRequests.AnyAsync(r => r.UserId == u.Id && r.Status == RequestStatus.Pending))
            throw new AppException("You already have a pending plan request.");
        if (req.PaymentMode == PaymentMode.Offline && req.RequestedPlan > u.Plan && await HttpContext.RequestServices.GetRequiredService<AutoRenewService>().PlansOnlineOnlyAsync())
            throw new AppException($"Plans are paid online through {Brand.Name}'s payment gateway. Choose Pay online.");
        if (req.PaymentMode == PaymentMode.Offline && req.RequestedPlan > u.Plan && string.IsNullOrWhiteSpace(req.PaymentReference))
            throw new AppException("Enter the payment reference (UTR / cheque / transaction number) for offline payment.");

        var r = new PlanRequest
        {
            UserId = u.Id,
            User = u,
            CurrentPlan = u.Plan,
            RequestedPlan = req.RequestedPlan,
            Cycle = req.RequestedPlan == PlanTier.Basic ? BillingCycle.Yearly : req.Cycle,
            PaymentMode = req.PaymentMode,
            PaymentReference = req.PaymentReference?.Trim(),
            Note = req.Note?.Trim()
        };
        db.PlanRequests.Add(r);
        var refText = req.PaymentReference != null ? ", ref " + req.PaymentReference : "";
        await notify.NotifyAdminsAsync("plan.request", "Plan request to review",
            $"{u.AgencyName} requested {PlanRules.Name(req.RequestedPlan)}{(req.RequestedPlan != PlanTier.Basic ? (req.Cycle == BillingCycle.Monthly ? ", monthly" : ", yearly") : "")} ({req.PaymentMode} payment{refText}).",
            "/admin/plan-requests");
        await db.SaveChangesAsync();
        return PlanRequestDto.From(r);
    }

    // ---------- API key (Premium Plus API) ----------

    [HttpPost("api-key")]
    public async Task<IActionResult> GenerateApiKey()
    {
        User.BlockWhenSwitched("create an API key");
        var u = await Me();
        if (!PlanRules.CanUseApi(u.Plan)) throw new AppException($"API distribution needs the {PlanRules.Name(PlanTier.PremiumPlusApi)} plan.", 403);
        var key = "m4t_" + Crypto.RandomToken(32);
        u.ApiKeyHash = Crypto.Sha256(key);
        u.ApiKeyPrefix = key[..10];
        await db.SaveChangesAsync();
        return Ok(new { apiKey = key, prefix = u.ApiKeyPrefix, message = "Copy this key now. It will not be shown again." });
    }

    [HttpDelete("api-key")]
    public async Task<IActionResult> RevokeApiKey()
    {
        var u = await Me();
        u.ApiKeyHash = null;
        u.ApiKeyPrefix = null;
        await db.SaveChangesAsync();
        return NoContent();
    }
}

public static class PlanCatalog
{
    private const string F1 = "See and book every event on the network";
    private const string F2 = "List your own events, with your own event website";
    private const string F3 = "Share your events with chosen partners";
    private const string F4 = "Open your events to the whole network";
    private const string F5 = "Your own API to distribute to other websites and apps";

    /// <summary>Read on every use, so admin's plan names (PlanRules.Name) show at once.</summary>
    public static List<PlanDto> All =>
    [
        new(PlanTier.Basic, PlanRules.Name(PlanTier.Basic), "See and book every event on the network", [F1]),
        new(PlanTier.BasicPlus, PlanRules.Name(PlanTier.BasicPlus), $"{PlanRules.Name(PlanTier.Basic)} + your own events and your own event website", [F1, F2]),
        new(PlanTier.Premium, PlanRules.Name(PlanTier.Premium), $"{PlanRules.Name(PlanTier.BasicPlus)} + share your events with chosen partners", [F1, F2, F3]),
        new(PlanTier.PremiumPlus, PlanRules.Name(PlanTier.PremiumPlus), $"{PlanRules.Name(PlanTier.Premium)} + open your events to the whole network", [F1, F2, F3, F4]),
        new(PlanTier.PremiumPlusApi, PlanRules.Name(PlanTier.PremiumPlusApi), $"{PlanRules.Name(PlanTier.PremiumPlus)} + your own distribution API", [F1, F2, F3, F4, F5]),
    ];
}
