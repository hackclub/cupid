-- Shop items can be free, can need an approved ship first (the sticker pack
-- for your first ship), and can be digital: no parcel, so no shipping
-- address, sent to the email on the person's Hack Club account instead.
ALTER TABLE shop_items DROP CONSTRAINT IF EXISTS shop_items_price_check;
ALTER TABLE shop_items ADD CONSTRAINT shop_items_price_check CHECK (price >= 0);
ALTER TABLE shop_items ADD COLUMN needs_ship BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE shop_items ADD COLUMN digital BOOLEAN NOT NULL DEFAULT false;
