using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>SLA dashboards and review collection (agents and portal travellers).</summary>
[ApiController]
[Route("api")]
public class SlaController(SlaReviewService sla) : ControllerBase
{
    /// <summary>Admin: SLA key indicators for every supplier.</summary>
    [HttpGet("admin/sla"), Authorize(Roles = nameof(UserRole.Admin))]
    public Task<SlaReportDto> Admin(int days = 90) => sla.ReportAsync(days);

    /// <summary>Admin: send due review requests now (normally hourly).</summary>
    [HttpPost("admin/sla/run-reviews"), Authorize(Roles = nameof(UserRole.Admin))]
    public async Task<IActionResult> RunReviews()
    {
        var (a, r, t) = await sla.RunAsync();
        return Ok(new { asked = a, reminded = r, travellers = t });
    }

    /// <summary>A supplier's own SLA numbers.</summary>
    [HttpGet("trust/my-sla"), Authorize]
    public Task<SlaReportDto> Mine(int days = 90) => sla.ReportAsync(days, User.UserId());

    [HttpGet("trust/traveller-reviews"), Authorize]
    public Task<List<TravellerReviewDto>> TravellerReviews() => sla.TravellerReviewsAsync(User.UserId());

    /// <summary>Buyer: trips to rate.</summary>
    [HttpGet("bookings/to-rate"), Authorize]
    public Task<List<ToRateDto>> ToRate() => sla.ToRateAsync(User.UserId());

    /// <summary>Traveller review page (private link from the review email / WhatsApp).</summary>
    [HttpGet("public/review/{token}"), AllowAnonymous, EnableRateLimiting("auth")]
    public Task<TravellerReviewPageDto> ReviewPage(string token) => sla.TravellerPageAsync(token);

    [HttpPost("public/review/{token}"), AllowAnonymous, EnableRateLimiting("auth")]
    public async Task<IActionResult> Review(string token, TravellerReviewRequest r)
    {
        await sla.TravellerReviewAsync(token, r);
        return Ok(new { message = "Thank you for your review." });
    }
}
