using Marketplace4Travel.Api.Contracts;
using Marketplace4Travel.Api.Data;
using Marketplace4Travel.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Marketplace4Travel.Api.Infrastructure;

public record BalanceEntryDto(int Id, string Kind, decimal Amount, decimal BalanceAfter, string Currency, string? OrderReference, string? Reference, string? Note, string CreatedBy, DateTime CreatedAt);
public record SubAgentBalanceDto(string Mode, decimal Balance, string Currency, decimal CreditLimit, decimal CreditUsed, List<BalanceEntryDto> Statement);
public record BalanceTopUp(decimal Amount, string? Reference, string? Note);

/// <summary>
/// Prepaid balance for an agency's portal sub-agents (owner decision: the agency chooses credit or prepaid per sub-agent).
/// The agency tops up the balance; each order is deducted when it is placed and goes back automatically if the order is
/// cancelled or rejected. The balance is in the agency's trade currency; orders in another currency can't use it.
/// </summary>
public class PortalBalances(AppDbContext db, NotificationService notify)
{
    public static BalanceEntryDto ToDto(PortalBalanceEntry e, string? orderRef) =>
        new(e.Id, e.Kind.ToString(), e.Amount, e.BalanceAfter, e.Currency, orderRef, e.Reference, e.Note, e.CreatedBy, e.CreatedAt);

    private void Entry(PortalCustomer c, BalanceEntryKind kind, decimal amount, int? orderId, string? reference, string? note, string by)
    {
        c.Balance = Math.Round(c.Balance + amount, 2);
        db.PortalBalanceEntries.Add(new PortalBalanceEntry
        {
            PortalCustomerId = c.Id, Kind = kind, Amount = amount, BalanceAfter = c.Balance, Currency = c.BalanceCurrency,
            ChannelOrderId = orderId, Reference = reference, Note = note, CreatedBy = by,
        });
    }

    /// <summary>The agency adds (or, negative, takes back) money on a sub-agent's prepaid balance.</summary>
    public async Task TopUpAsync(PortalCustomer c, BalanceTopUp r, string by)
    {
        if (r.Amount == 0) throw new AppException("Enter an amount.");
        if (Math.Abs(r.Amount) > 100_000_000) throw new AppException("That amount is too large.");
        if (c.Balance + r.Amount < 0) throw new AppException($"The balance can't go below zero (it is {c.BalanceCurrency} {c.Balance:N2}).");
        Entry(c, r.Amount > 0 ? BalanceEntryKind.TopUp : BalanceEntryKind.Adjustment, Math.Round(r.Amount, 2), null, Clean(r.Reference), Clean(r.Note), by);
        await db.SaveChangesAsync();
    }

    /// <summary>Takes a new order's amount from the balance (called when the order is placed; throws if it isn't enough).</summary>
    public void Charge(PortalCustomer c, decimal amount, string currency)
    {
        if (!currency.Equals(c.BalanceCurrency, StringComparison.OrdinalIgnoreCase))
            throw new AppException($"Your balance is in {c.BalanceCurrency} and this product is priced in {currency}. Please contact the agency.");
        if (c.Balance < amount)
            throw new AppException($"This order ({currency} {amount:N2}) is more than your balance ({c.BalanceCurrency} {c.Balance:N2}). Please ask the agency to top it up.");
        c.Balance = Math.Round(c.Balance - amount, 2);
    }

    /// <summary>Records the deduction once the order exists (so the statement shows its reference).</summary>
    public void RecordCharge(PortalCustomer c, ChannelOrder o, string title) =>
        db.PortalBalanceEntries.Add(new PortalBalanceEntry
        {
            PortalCustomerId = c.Id, Kind = BalanceEntryKind.Order, Amount = -o.TotalAmount, BalanceAfter = c.Balance, Currency = c.BalanceCurrency,
            ChannelOrderId = o.Id, Reference = o.Reference, Note = title, CreatedBy = "Order",
        });

    /// <summary>Gives back the amount of prepaid orders that ended cancelled / rejected / failed and weren't refunded yet.</summary>
    public async Task<int> SettleAsync(int? customerId, CancellationToken ct = default)
    {
        var q = db.ChannelOrders.Include(o => o.Booking).Include(o => o.PortalCustomer).Include(o => o.Inventory)
            .Where(o => o.Payment == OrderPayment.Prepaid && o.RefundedAt == null && o.PortalCustomerId != null &&
                        (o.CancelledAt != null || o.Booking == null || o.Booking.Status == BookingStatus.Cancelled || o.Booking.Status == BookingStatus.Rejected));
        if (customerId != null) q = q.Where(o => o.PortalCustomerId == customerId);
        var list = await q.Take(500).ToListAsync(ct);
        foreach (var o in list)
        {
            o.RefundedAt = DateTime.UtcNow;
            Entry(o.PortalCustomer!, BalanceEntryKind.Refund, o.TotalAmount, o.Id, o.Reference, $"Cancelled: {o.Inventory?.Title}", "System");
            await notify.NotifyAsync(o.OwnerId, "channel.refund", "Prepaid order refunded",
                $"{o.Reference}: {o.Currency} {o.TotalAmount:N2} went back to {o.PortalCustomer!.Name}'s balance (order cancelled).", "/app/my-portal?tab=customers", email: false);
        }
        if (list.Count > 0) await db.SaveChangesAsync(ct);
        return list.Count;
    }

    public async Task<SubAgentBalanceDto> ForCustomerAsync(PortalCustomer c, decimal creditUsed)
    {
        await SettleAsync(c.Id);
        var rows = await db.PortalBalanceEntries.AsNoTracking().Where(e => e.PortalCustomerId == c.Id).OrderByDescending(e => e.Id).Take(200).ToListAsync();
        var refs = await db.ChannelOrders.AsNoTracking().Where(o => rows.Select(r => r.ChannelOrderId).Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.Reference);
        return new SubAgentBalanceDto(c.BalanceMode.ToString(), c.Balance, c.BalanceCurrency, c.CreditLimit, creditUsed,
            rows.Select(r => ToDto(r, r.ChannelOrderId != null ? refs.GetValueOrDefault(r.ChannelOrderId.Value) : null)).ToList());
    }

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
}
