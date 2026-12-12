using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Marketplace4Travel.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Controllers;

/// <summary>The seller's own inventory (needs Basic Plus or higher).</summary>
[ApiController]
[Authorize]
[Route("api/inventory")]
public class InventoryController(AppDbContext db, InventoryWriter writer, MarketService market, NotificationService notify, UploadGuard guard, ListingExpiryService expiry) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<List<InventoryDto>>> Mine(
        [FromQuery] InventoryCategory? category, [FromQuery] InventoryStatus? status, [FromQuery] string? q)
    {
        var id = User.UserId();
        var query = db.Inventories.Include(i => i.SelectedAgents).ThenInclude(s => s.Agent).Include(i => i.Rates)
            .Where(i => i.SellerId == id && i.SupplierConnectionId == null && i.IssuedForId == null && Products.On.Contains(i.Category)); // supplier-API listings live on Supplier APIs
        if (category.HasValue) query = query.Where(i => i.Category == category);
        if (status.HasValue) query = query.Where(i => i.Status == status);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.Trim();
            query = query.Where(i => i.Title.ToLower().Contains(term.ToLower()) || (i.Origin != null && i.Origin.ToLower().Contains(term.ToLower())) ||
                                     (i.Destination != null && i.Destination.ToLower().Contains(term.ToLower())));
        }

        var items = await query.OrderByDescending(i => i.Id).ToListAsync();
        var ids = items.Select(i => i.Id).ToList();
        var counts = await db.Bookings.Where(b => ids.Contains(b.InventoryId))
            .GroupBy(b => b.InventoryId).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.Count);
        var result = new List<InventoryDto>();
        foreach (var i in items) result.Add(await ToDto(i, counts.GetValueOrDefault(i.Id)));
        return result;
    }

    [HttpGet("{id:int}")]
    public async Task<ActionResult<InventoryDto>> Get(int id)
    {
        var inv = await Load(id);
        var count = await db.Bookings.CountAsync(b => b.InventoryId == id);
        return await ToDto(inv, count);
    }

    /// <summary>Sales, stock and break-even figures for one of my listings.</summary>
    [HttpGet("{id:int}/performance")]
    public async Task<ActionResult<InventoryPerformanceDto>> Performance(int id, [FromServices] StockInsights insights) =>
        await insights.BuildAsync(await Load(id));

    /// <summary>How this listing compares with the market (price API or my own reference price), what the next check costs, and featuring.</summary>
    [HttpGet("{id:int}/market-check")]
    public async Task<ActionResult<ListingMarketCheckDto>> MarketCheck(int id, [FromServices] DealSettings settings, [FromServices] MarketPriceService prices,
        [FromServices] ServiceBilling billing) => await BuildMarketCheck(await Load(id), settings, prices, billing, null);

    /// <summary>"Check now": a paid (or plan-covered) price check on this listing.</summary>
    [HttpPost("{id:int}/market-check")]
    public async Task<ActionResult<ListingMarketCheckDto>> RunMarketCheck(int id, [FromServices] DealSettings settings, [FromServices] MarketPriceService prices,
        [FromServices] ServiceBilling billing, CancellationToken ct)
    {
        var inv = await Load(id);
        if (inv.IsResale) throw new AppException("Resale listings use the original listing's price check.");
        var (charge, _) = await prices.CheckListingAsync(inv, manual: true, ct);
        if (!charge.Allowed) throw new AppException(charge.Message, 402);
        return await BuildMarketCheck(inv, settings, prices, billing, charge.Message);
    }

    /// <summary>Feature this listing in the lowest-fare deals (paid from the wallet or the pay-later bill).</summary>
    [HttpPost("{id:int}/feature")]
    public async Task<IActionResult> Feature(int id, PayWithRequest req, [FromServices] ServiceBilling billing)
    {
        var inv = await Load(id);
        var until = await billing.BuyFeaturedAsync(User.UserId(), inv, req.PayWith);
        return Ok(new { featuredUntil = until, message = $"Featured until {until:dd MMM yyyy}." });
    }

    private async Task<ListingMarketCheckDto> BuildMarketCheck(Inventory inv, DealSettings settings, MarketPriceService prices, ServiceBilling billing, string? chargeMessage)
    {
        var me = await db.Users.FindAsync(User.UserId());
        var s = await settings.GetAsync();
        var bill = await billing.GetSettingsAsync();
        var mode = s.Compare[inv.Category];
        var active = await prices.ActiveProvidersAsync();
        var capable = active.SelectMany(prices.CategoriesOf).ToHashSet();
        var provider = MarketPriceService.ProviderFor(inv.Category, s, active, prices.CategoriesOf);
        var lookup = provider != null && !inv.IsResale ? prices.BuildLookup(inv, me!.MarketCode, provider) : null;
        string? reason = null;
        if (inv.IsResale) reason = "Resale listings use the original listing's price check.";
        else if (!capable.Contains(inv.Category)) reason = "No price API covers this kind of product yet. Enter the market price you've seen elsewhere.";
        else if (mode != CompareSource.Api) reason = "The admin compares this category with the seller's own price, not an API.";
        else if (lookup == null) reason = inv.Category == InventoryCategory.Airline
            ? "Needs airport codes in From/To, e.g. 'New Delhi (DEL)', and a future departure date."
            : "This listing is missing details the price API needs (name, city or a future date).";

        var quote = lookup == null ? null : await db.MarketPriceQuotes.FirstOrDefaultAsync(q => q.Key == lookup.Key);
        var entitled = !bill.Enabled || inv.MarketCheckValidUntil > DateTime.UtcNow;
        var preview = reason == null ? await billing.PreviewCheckAsync(me!.Id, manual: true) : null;
        var featureOn = bill.Enabled && bill.ChargeFeatured;
        return new ListingMarketCheckDto(mode.ToString(), capable.Contains(inv.Category), reason, provider?.Name, lookup?.Label,
            quote == null || !entitled ? null : MarketQuoteDto.From(quote), inv.MarketReferencePrice, inv.MarketReferenceSource,
            inv.TierPrice(CustomerTier.Open, inv.NetPrice), preview, inv.MarketCheckValidUntil, inv.FeaturedUntil,
            featureOn && bill.PrepaidEnabled ? bill.FeaturedPrepaid : featureOn ? null : 0,
            featureOn && bill.PayLaterEnabled ? bill.FeaturedPayLater : null, bill.FeaturedDays, chargeMessage);
    }

    /// <summary>Resell a supplier's listing to your own buyers (resale chain). Premium plan and above, with a handshake.</summary>
    [HttpPost("{sourceId:int}/resell")]
    public async Task<ActionResult<InventoryDto>> Resell(int sourceId, ResellRequest req)
    {
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var source = await db.Inventories.Include(i => i.Seller).FirstOrDefaultAsync(i => i.Id == sourceId) ?? throw new AppException("Not found", 404);
        if (!await market.CanSeeAsync(me.Id, sourceId)) throw new AppException("This listing is not shared with you.", 404);
        if (source.IsResale && await market.ResaleViewAsync(source) == null) throw new AppException("This listing's supply chain is not available.");

        var inv = await writer.CreateResaleAsync(source, req, me);
        db.Inventories.Add(inv);
        await notify.NotifyAsync(source.SellerId, "resale.new", "Your listing is being resold",
            $"{me.AgencyName} ({me.MarketCode}) now resells {source.Title} to their buyers. Their bookings reach you as purchases on credit.", "/app/network?tab=buyers");
        await db.SaveChangesAsync();
        return await ToDto(await Load(inv.Id), 0);
    }

    private async Task<InventoryDto> ToDto(Inventory i, int count)
    {
        if (!i.IsResale) return InventoryDto.From(i, count);
        var rv = await market.ResaleViewAsync(i);
        var source = await db.Inventories.Include(x => x.Seller).FirstAsync(x => x.Id == i.SourceInventoryId);
        var info = new ResaleInfoDto(source.Id, source.Seller.AgencyName, source.Currency, i.ResaleFxRate, rv?.LeafBase, rv != null, rv?.Chain.Links.Count - 1 ?? 0);
        return InventoryDto.From(i, count, info, rv?.LeafBase ?? 0, rv?.Available ?? 0);
    }

    [HttpPost]
    public async Task<ActionResult<InventoryDto>> Create(InventoryUpsertRequest req)
    {
        var me = await Seller();
        var inv = new Inventory { SellerId = me.Id };
        await writer.ApplyAsync(inv, req, me, isNew: true);
        db.Inventories.Add(inv);
        await db.SaveChangesAsync();
        MarketPriceService.QueueWatch(HttpContext.RequestServices.GetRequiredService<IServiceScopeFactory>(), inv.Id);
        return CreatedAtAction(nameof(Get), new { id = inv.Id }, await ToDto(await Load(inv.Id), 0));
    }

    [HttpPut("{id:int}")]
    public async Task<ActionResult<InventoryDto>> Update(int id, InventoryUpsertRequest req)
    {
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        var inv = await Load(id, withRates: true);
        await writer.ApplyAsync(inv, req, me, isNew: false);
        await db.SaveChangesAsync();
        MarketPriceService.QueueWatch(HttpContext.RequestServices.GetRequiredService<IServiceScopeFactory>(), inv.Id);
        var count = await db.Bookings.CountAsync(b => b.InventoryId == id);
        return await ToDto(await Load(id), count);
    }

    [HttpPatch("{id:int}/status")]
    public async Task<ActionResult<InventoryDto>> SetStatus(int id, InventoryStatusRequest req)
    {
        var inv = await Load(id);
        if (req.Status == InventoryStatus.Active)
        {
            // Turning a listing on needs a plan that allows it (a downgraded or expired plan can't bring paused listings back).
            var me = await Seller();
            if (inv.PausedForPlan)
                throw new AppException("This listing was paused because of your plan or an unpaid platform-fee bill. Renew your plan or pay the bill to bring it back.", 403);
            if (!PlanRules.Allows(me.Plan, inv.Visibility))
                throw new AppException($"Your plan ({PlanRules.Name(me.Plan)}) doesn't allow this visibility. Change the listing's visibility or upgrade.", 403);
        }
        if (req.Status == InventoryStatus.Active && inv.AvailableQuantity <= 0 && !inv.UseRateCalendar && !inv.IsResale)
            throw new AppException("No quantity left. Increase the total quantity to reactivate.");
        inv.Status = req.Status;
        inv.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        return await ToDto(inv, 0);
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id)
    {
        var inv = await Load(id);
        if (await db.Bookings.AnyAsync(b => b.InventoryId == id))
            throw new AppException("This inventory has bookings and can't be deleted. Pause it instead.");
        if (await db.Inventories.AnyAsync(x => x.SourceInventoryId == id))
            throw new AppException("Other agents resell this listing. Pause it, or turn off resale, instead of deleting it.");
        db.Inventories.Remove(inv);
        await db.SaveChangesAsync();
        return NoContent();
    }

    /// <summary>Connected buyers that can be picked as "selected agents".</summary>
    [HttpGet("selectable-agents")]
    public async Task<ActionResult<List<AgentSummary>>> SelectableAgents()
    {
        var id = User.UserId();
        var buyers = await db.Connections.Include(c => c.Buyer)
            .Where(c => c.SellerId == id && c.Status == ConnectionStatus.Accepted)
            .Select(c => c.Buyer).ToListAsync();
        return buyers.Select(AgentSummary.From).ToList();
    }

    // ---------------- Rate calendar ----------------

    [HttpGet("{id:int}/rates")]
    public async Task<ActionResult<List<RateDto>>> Rates(int id, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
    {
        await Load(id);
        var f = (from ?? DateTime.UtcNow.Date.AddDays(-7)).Date;
        var t = (to ?? f.AddDays(120)).Date;
        var rates = await db.InventoryRates.Where(r => r.InventoryId == id && r.Date >= f && r.Date <= t).OrderBy(r => r.Date).ToListAsync();
        return rates.Select(r => new RateDto(r.Date, r.NetPrice, r.TotalQuantity, r.AvailableQuantity, r.IsClosed, r.PurchaseCost, FareBuckets.ParseRate(r.BucketsJson), r.BlockedQuantity)).ToList();
    }

    [HttpPost("{id:int}/rates/bulk")]
    public async Task<IActionResult> BulkRates(int id, BulkRateRequest req)
    {
        var inv = await Load(id, withRates: true);
        if (inv.IsResale) throw new AppException("Dates and stock of a resale listing come from your supplier.");
        var changed = writer.ApplyBulkRates(inv, req);
        await db.SaveChangesAsync();
        if (inv.Status == InventoryStatus.Expired) { await expiry.ReopenIfExtendedAsync(inv); await db.SaveChangesAsync(); } // new dates = back on sale
        return Ok(new { changed, message = $"{changed} date(s) updated." });
    }

    [HttpPost("{id:int}/rates/delete")]
    public async Task<IActionResult> DeleteRates(int id, RateDeleteRequest req)
    {
        var inv = await Load(id, withRates: true);
        var removed = writer.DeleteRates(inv, req.From, req.To);
        await db.SaveChangesAsync();
        return Ok(new { removed, message = $"{removed} date(s) removed. Dates with bookings were kept." });
    }

    // ---------------- Bulk upload ----------------

    [HttpGet("import/template")]
    public IActionResult Template([FromQuery] InventoryCategory category)
    {
        var bytes = InventoryImport.Template(category);
        return File(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", $"marketplace4travel-{category.ToString().ToLowerInvariant()}-template.xlsx");
    }

    /// <summary>
    /// Imports listings from .xlsx or .csv. With dryRun=true nothing is saved: each row comes back with its errors so the seller can fix them first.
    /// Rows are all-or-nothing. If any row has an error, nothing is imported.
    /// </summary>
    [HttpPost("import")]
    [RequestSizeLimit(UploadGuard.RequestLimit)]
    [RequestFormLimits(MultipartBodyLengthLimit = UploadGuard.RequestLimit)]
    public async Task<IActionResult> Import([FromQuery] InventoryCategory category, [FromQuery] bool dryRun, IFormFile file)
    {
        var me = await Seller();
        // Size (admin) and uploads per hour / day (UploadGuard); the file isn't kept.
        var up = await guard.CheckAsync(file, UploadAreas.Import, null, "", "Choose a file to upload.", stored: false, clean: false);
        await guard.AcceptedAsync(up, null);

        List<Dictionary<string, string>> rows;
        await using (var s = new MemoryStream(up.Bytes))
        {
            try { rows = InventoryImport.ReadRows(s, file.FileName); }
            catch (AppException) { throw; }
            catch { throw new AppException("The file could not be read. Use the template and save as .xlsx or .csv."); }
        }
        if (rows.Count == 0) throw new AppException("The file has no data rows.");

        var results = new List<ImportRow>();
        var pending = new List<Inventory>();
        for (var i = 0; i < rows.Count; i++)
        {
            var rowNumber = i + 2; // header is row 1
            try
            {
                var req = InventoryImport.ToRequest(category, rows[i]);
                var inv = new Inventory { SellerId = me.Id };
                await writer.ApplyAsync(inv, req, me, isNew: true);
                pending.Add(inv);
                results.Add(new ImportRow(rowNumber, inv.Title, true, null));
            }
            catch (AppException ex)
            {
                results.Add(new ImportRow(rowNumber, rows[i].GetValueOrDefault("title") ?? "", false, ex.Message));
            }
        }

        var errors = results.Count(r => !r.Ok);
        var imported = 0;
        if (!dryRun && errors == 0)
        {
            db.Inventories.AddRange(pending);
            await db.SaveChangesAsync();
            imported = pending.Count;
        }
        return Ok(new { total = rows.Count, valid = rows.Count - errors, errors, imported, rows = results });
    }

    public record ImportRow(int Row, string Title, bool Ok, string? Error);

    private async Task<User> Seller()
    {
        var me = await db.Users.FindAsync(User.UserId()) ?? throw new AppException("Not found", 404);
        if (!PlanRules.CanCreateInventory(me.Plan))
            throw new AppException("Adding your own inventory needs the Basic Plus plan or higher. Upgrade from the Plans page.", 403);
        return me;
    }

    private async Task<Inventory> Load(int id, bool withRates = false)
    {
        var me = User.UserId();
        var q = db.Inventories.Include(i => i.SelectedAgents).ThenInclude(s => s.Agent).AsQueryable();
        q = q.Include(i => i.Rates);
        return await q.FirstOrDefaultAsync(i => i.Id == id && i.SellerId == me)
               ?? throw new AppException("Inventory not found.", 404);
    }
}
