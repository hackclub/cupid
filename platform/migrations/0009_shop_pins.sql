-- The items each person pinned in the shop (the ones they want). Their
-- pinned items come first in the shop for them.
CREATE TABLE shop_pins (
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  item_id BIGINT NOT NULL REFERENCES shop_items (id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, item_id)
);
