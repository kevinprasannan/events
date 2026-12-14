namespace Marketplace4Travel.Api.Infrastructure;

/// <summary>
/// MP4 is a technical provider (23 Nov 2026: "marketplace act as a technical provider for easy use, not customer complaints or PNR problem,
/// delay request they will not handle, this is the agenda"; chose agency ↔ supplier only). Complaints about bookings, PNR / ticket problems,
/// late requests, booking changes, visa delays, refund and manual-payment disputes are between the buyer agency and the supplier: MP4 admins
/// are not alerted, not a party in those chats and do not decide them (they can still read them on Live Monitor / Complaints &amp; SLA).
/// MP4 still gives technical support (support chat, support tickets, complaints not about a booking) and handles its own money
/// (plans, fee bills, gateway payouts, ticket-resale escrow). Airline-API fares (booked through the MP4 team) are hidden.
/// <c>Platform:HandlesServiceIssues=true</c> brings the old behaviour back; only the test runner sets it, so older suites keep their checks.
/// </summary>
public static class PlatformRole
{
    public static bool HandlesServiceIssues { get; set; }

    /// <summary>Owner, 14 Dec 2026: "NO HANDSHAKE BETWEEN THE AGENCY". Each business lists and sells only its own events (its website, the main
    /// site's checkout into its own gateway, in-house). New connections, join links and bookings between two agencies are refused.
    /// <c>Platform:Handshakes=true</c> brings them back (the test runner sets it so older B2B suites keep working).</summary>
    public static bool Handshakes { get; set; }

    public const string NoHandshakes = "Agencies don't buy from or sell to each other here: each business sells its own events to its customers.";

    public static string Notice => $"{Brand.Name} is the technology platform. Complaints, PNR / ticket problems and delays are handled between the buyer agency and the supplier.";
}
