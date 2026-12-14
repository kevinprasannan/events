-- 13 Dec 2026: child tickets for events + group entry. PostgreSQL. Run once on a database that already has the tables.
-- Booking.ChildTickets: which of the booking's event tickets are child tickets ("S1-A12,S3*2"); EventTicket.Child: a child ticket.
-- Child prices, the age limit and the entry mode (one QR per person / per booking / both) live inside the listing's EventJson: no column.
ALTER TABLE "Bookings" ADD COLUMN IF NOT EXISTS "ChildTickets" character varying(4000) NULL;
ALTER TABLE "EventTickets" ADD COLUMN IF NOT EXISTS "Child" boolean NOT NULL DEFAULT FALSE;
