-- Platform fee collected from the buyer (owner, 20 Nov 2026): the supplier chooses (account default + per listing). Safe to run twice.
-- Supplier's default and each listing's own choice (null = the supplier's default).
ALTER TABLE public."Users" ADD COLUMN IF NOT EXISTS "FeeFromBuyer" boolean NOT NULL DEFAULT false;
ALTER TABLE public."Inventories" ADD COLUMN IF NOT EXISTS "FeeFromBuyer" boolean;
-- The fee line on a booking (in the booking currency, part of TotalAmount).
ALTER TABLE public."Bookings" ADD COLUMN IF NOT EXISTS "BuyerFee" numeric(18,2) NOT NULL DEFAULT 0;
-- The fee on the supplier's bill was collected from the buyer.
ALTER TABLE public."PlatformFees" ADD COLUMN IF NOT EXISTS "FromBuyer" boolean NOT NULL DEFAULT false;

-- Agency websites as installable apps: the agency's own app icon (square PNG). Empty = an icon with the brand's initials.
ALTER TABLE public."Portals" ADD COLUMN IF NOT EXISTS "AppIconUrl" character varying(500);
