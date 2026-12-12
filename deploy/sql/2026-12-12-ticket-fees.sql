-- EventGaruda phase 4 (12 Dec 2026): ticket fees. The booking fee a website / mini-site / API customer paid on top of the tickets (the
-- platform fee passed to the buyer; part of TotalAmount). Fee settings (who pays, website sales, monthly cap per plan) live in SiteSettings
-- "fees.settings". Safe to run twice.
ALTER TABLE "ChannelOrders" ADD COLUMN IF NOT EXISTS "BookingFee" numeric(18,2) NOT NULL DEFAULT 0;
