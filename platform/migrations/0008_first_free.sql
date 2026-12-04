-- An item whose first one is free for anyone with an approved ship (the
-- sticker pack): after that, or before shipping, it costs its price.
ALTER TABLE shop_items ADD COLUMN first_free BOOLEAN NOT NULL DEFAULT false;
