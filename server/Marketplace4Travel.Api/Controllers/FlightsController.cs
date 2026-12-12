using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Flight search for agents: every seller's airline fares at the agent's own price, grouped by flight.</summary>
[ApiController]
[Authorize]
[Route("api/flights")]
public class FlightsController(AppDbContext db, FlightService flights) : ControllerBase
{
    [HttpGet("options")]
    [AllowAnonymous]
    public Task<FlightOptionsDto> Options() => flights.OptionsAsync();

    [HttpPost("search")]
    public async Task<FlightSearchResultDto> Search(FlightSearchRequest req, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await flights.SearchAsync(new FlightViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), req));
    }

    /// <summary>Routes and dates on sale for this agent (for the From / To pickers).</summary>
    [HttpGet("routes")]
    public Task<List<FlightRouteDto>> Routes() => flights.RoutesAsync(new FlightViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"));

    [HttpPost("book")]
    public async Task<List<FlightBookResultDto>> Book(FlightBookRequest req)
    {
        // The customer's mobile is compulsory on agents' bookings, with the country code (24 Nov 2026).
        if (Phones.RequiredOnBookings)
            req = req with { CustomerPhone = Phones.Require(req.CustomerPhone, await db.Users.Where(u => u.Id == User.UserId()).Select(u => u.MarketCode).FirstAsync()) };
        return await flights.BookAsync(User.UserId(), req);
    }

    /// <summary>My requests for airline-API fares.</summary>
    [HttpGet("requests")]
    public async Task<List<FlightEnquiryDto>> Requests()
    {
        var me = User.UserId();
        var rows = await db.FlightEnquiries.AsNoTracking().Where(e => e.UserId == me).OrderByDescending(e => e.Id).Take(200).ToListAsync();
        return rows.Select(FlightService.ToDto).ToList();
    }
}

/// <summary>The public flight search on the home page. Shows the Open price (or none, as admin chooses); booking needs a login.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/public/flights")]
public class PublicFlightsController(FlightService flights, PublicViewService view) : ControllerBase
{
    [HttpGet("routes")]
    public async Task<List<FlightRouteDto>> Routes()
    {
        var s = await flights.OptionsAsync();
        if (s.PublicMode == FlightPublicMode.Off) throw new AppException("Log in to search flights.", 401);
        var (mode, _) = await view.RequireAsync(InventoryCategory.Airline);
        var r = await flights.RoutesAsync(new FlightViewer.Public(s.PublicMode == FlightPublicMode.LoginToSee));
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r) : r;
    }

    [HttpPost("search")]
    [EnableRateLimiting("auth")]
    public async Task<FlightSearchResultDto> Search(FlightSearchRequest req, [FromServices] LookToBook l2b)
    {
        var s = await flights.OptionsAsync();
        if (s.PublicMode == FlightPublicMode.Off) throw new AppException("Log in to search flights.", 401);
        var (mode, take) = await view.RequireAsync(InventoryCategory.Airline);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await flights.SearchAsync(new FlightViewer.Public(s.PublicMode == FlightPublicMode.LoginToSee), req);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }
}

[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/flights")]
public class AdminFlightsController(AppDbContext db, FlightService flights) : ControllerBase
{
    [HttpGet("settings")]
    public Task<FlightSettingsDto> Settings() => flights.GetSettingsAsync();

    [HttpPut("settings")]
    public async Task<FlightSettingsDto> Save(FlightSettingsDto s)
    {
        await flights.SaveSettingsAsync(s);
        return await flights.GetSettingsAsync();
    }

    public record TestRequest(string From, string To, DateTime Date);

    [HttpPost("test")]
    public Task<object> Test(TestRequest r) => flights.TestApiAsync(r.From, r.To, r.Date);

    [HttpGet("requests")]
    public async Task<List<FlightEnquiryDto>> Requests([FromQuery] FlightEnquiryStatus? status)
    {
        var q = db.FlightEnquiries.AsNoTracking().Include(e => e.User).AsQueryable();
        if (status.HasValue) q = q.Where(e => e.Status == status);
        return (await q.OrderByDescending(e => e.Id).Take(300).ToListAsync()).Select(FlightService.ToDto).ToList();
    }

    [HttpPost("requests/{id:int}")]
    public async Task<FlightEnquiryDto> Update(int id, FlightEnquiryUpdate u) => FlightService.ToDto(await flights.UpdateEnquiryAsync(id, u));
}

/// <summary>Airport and airline master, flight-number fill and GMT-based timing for flight listings (Infrastructure/FlightMaster.cs).</summary>
[ApiController]
[Route("api/flight-master")]
public class FlightMasterController(AppDbContext db) : ControllerBase
{
    /// <summary>World airports by code, city or name (public: the flight search pickers use it too).</summary>
    [HttpGet("airports")]
    public object Airports([FromQuery] string? q, [FromQuery] int take = 15) =>
        FlightMaster.SearchAirports(q, Math.Clamp(take, 1, 50)).Select(a => new { a.Code, a.Name, a.City, a.Country, a.TimeZone, a.Label });

    [HttpGet("airlines")]
    [ResponseCache(Duration = 86400)]
    public object Airlines() => FlightMaster.Airlines.Values.OrderBy(a => a.Name).Select(a => new { a.Code, a.Name, a.Country });

    [HttpGet("timing")]
    public ActionResult<FlightTiming?> Timing([FromQuery] string? from, [FromQuery] string? to, [FromQuery] DateTime? date, [FromQuery] string? dep, [FromQuery] string? arr) =>
        FlightMaster.Timing(from, to, date, dep, arr);

    /// <summary>Connecting flights: the listing form's live check (layovers, total time, arrival day, stops, problems to fix).</summary>
    [Authorize]
    [HttpPost("journey")]
    public ActionResult<JourneyResult?> Journey(JourneyRequest req) =>
        req.Legs is { Count: > 1 } legs ? FlightMaster.Journey(legs, req.Origin, req.Destination, req.Date, req.FlightNumber, req.Airline, req.Aircraft, req.DepartureTime, req.ArrivalTime) : null;

    /// <summary>Fill a flight listing from its number: an earlier listing of the same flight on the platform, or the airline from its code.</summary>
    [Authorize]
    [HttpGet("lookup")]
    public async Task<ActionResult<FlightLookup?>> Lookup([FromQuery] string? no, [FromQuery] string? from, [FromQuery] string? to) =>
        await FlightMaster.LookupAsync(db, no, from, to);
}
