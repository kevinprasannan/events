using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>Search for hotels, holidays, bus, car, visa, activities, sightseeing, helicopter and cruise (agents).</summary>
[ApiController]
[Authorize]
[Route("api/search")]
public class SearchController(ProductSearch search) : ControllerBase
{
    [HttpGet("options")]
    public Task<SearchOptionsDto> Options([FromQuery] InventoryCategory category) => search.OptionsAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), category);

    [HttpPost]
    public async Task<ProductSearchResultDto> Search(ProductSearchRequest req, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await search.SearchAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), req));
    }

    /// <summary>Buses on a route and date (rich bus search: times, points, seats left, seat types).</summary>
    [HttpPost("buses")]
    public async Task<BusSearchResultDto> Buses(BusSearchRequest req, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await search.BusesAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), req));
    }

    /// <summary>Events: every event the viewer may book, with shows, tickets left and section prices.</summary>
    [HttpPost("events")]
    public async Task<EventSearchResultDto> Events([FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await search.EventsAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1")));
    }

    /// <summary>Cruises: every sailing the viewer may book, with dates, cabins left and per-person fares by cabin type.</summary>
    [HttpPost("cruises")]
    public async Task<CruiseSearchResultDto> Cruises(CruiseSearchRequest req, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await search.CruisesAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), req));
    }

    /// <summary>Transfers: pickup points (airports, stations, zones) and where each goes.</summary>
    [HttpGet("transfers/options")]
    public Task<TransferOptionsDto> TransferOptions() => search.TransferOptionsAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"));

    [HttpPost("transfers")]
    public async Task<TransferSearchResultDto> Transfers(TransferSearchRequest req, [FromServices] LookToBook l2b, [FromServices] TrustService trust)
    {
        Response.LookWarning(await l2b.AgentAsync(User.UserId(), User.IsSwitched()));
        return await trust.WithTrustAsync(await search.TransfersAsync(new CatalogViewer.Agent(User.UserId(), Request.Headers["X-M4T-Own"] == "1"), req));
    }
}

/// <summary>The same searches for visitors (Open price or none, as admin chooses in Flight Search settings); booking needs a login.</summary>
[ApiController]
[AllowAnonymous]
[Route("api/public/search")]
public class PublicSearchController(ProductSearch search, CatalogService flights, PublicViewService view) : ControllerBase
{
    private async Task<CatalogViewer> Viewer()
    {
        var s = await flights.OptionsAsync();
        if (s.PublicMode == PublicSearchMode.Off) throw new AppException("Log in to search.", 401);
        return new CatalogViewer.Public(s.PublicMode == PublicSearchMode.LoginToSee);
    }

    /// <summary>Which categories visitors may search (Off / Teaser / Full), so the page shows only those tabs.</summary>
    [HttpGet("view")]
    public async Task<PublicViewSettingsDto> View() => await view.GetAsync();

    [HttpGet("options")]
    public async Task<SearchOptionsDto> Options([FromQuery] InventoryCategory category)
    {
        var (mode, _) = await view.RequireAsync(category);
        var o = await search.OptionsAsync(await Viewer(), category);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(o) : o;
    }

    [HttpPost]
    [EnableRateLimiting("auth")]
    public async Task<ProductSearchResultDto> Search(ProductSearchRequest req, [FromServices] LookToBook l2b)
    {
        var (mode, take) = await view.RequireAsync(req.Category);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await search.SearchAsync(await Viewer(), req);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }

    [HttpGet("transfers/options")]
    public async Task<TransferOptionsDto> TransferOptions()
    {
        await view.RequireAsync(InventoryCategory.Car);
        return await search.TransferOptionsAsync(await Viewer());
    }

    [HttpPost("buses")]
    [EnableRateLimiting("auth")]
    public async Task<BusSearchResultDto> Buses(BusSearchRequest req, [FromServices] LookToBook l2b)
    {
        var (mode, take) = await view.RequireAsync(InventoryCategory.Bus);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await search.BusesAsync(await Viewer(), req);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }

    [HttpPost("events")]
    [EnableRateLimiting("auth")]
    public async Task<EventSearchResultDto> Events([FromServices] LookToBook l2b)
    {
        var (mode, take) = await view.RequireAsync(InventoryCategory.Event);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await search.EventsAsync(await Viewer());
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }

    [HttpPost("cruises")]
    [EnableRateLimiting("auth")]
    public async Task<CruiseSearchResultDto> Cruises(CruiseSearchRequest req, [FromServices] LookToBook l2b)
    {
        var (mode, take) = await view.RequireAsync(InventoryCategory.Cruise);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await search.CruisesAsync(await Viewer(), req);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }

    [HttpPost("transfers")]
    [EnableRateLimiting("auth")]
    public async Task<TransferSearchResultDto> Transfers(TransferSearchRequest req, [FromServices] LookToBook l2b)
    {
        var (mode, take) = await view.RequireAsync(InventoryCategory.Car);
        Response.LookWarning(await l2b.PublicAsync(HttpContext));
        var r = await search.TransfersAsync(await Viewer(), req);
        return mode == PublicViewMode.Teaser ? PublicViewService.Trim(r, take) : r;
    }
}

/// <summary>Admin: what public visitors may see per category (Off / Teaser / Full), teaser length and deals on the home page.</summary>
[ApiController]
[Authorize(Roles = nameof(UserRole.Admin))]
[Route("api/admin/public-view")]
public class AdminPublicViewController(PublicViewService view) : ControllerBase
{
    [HttpGet]
    public Task<PublicViewSettingsDto> Get() => view.GetAsync();

    [HttpPut]
    public Task<PublicViewSettingsDto> Save(PublicViewSettingsDto s) => view.SaveAsync(s);
}
