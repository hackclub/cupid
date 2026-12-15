-- Likes on comments, like the likes on games (0003): one per account and
-- comment. comments.likes counts them, kept by the trigger below (also when
-- an account or a comment goes, by cascade). They never earn coins.
CREATE TABLE comment_likes (
  comment_id BIGINT NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);
CREATE INDEX comment_likes_user ON comment_likes (user_id);

ALTER TABLE comments ADD COLUMN likes INTEGER NOT NULL DEFAULT 0;

CREATE FUNCTION comment_likes_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE comments SET likes = likes + 1 WHERE id = NEW.comment_id;
    RETURN NEW;
  END IF;
  UPDATE comments SET likes = GREATEST(likes - 1, 0) WHERE id = OLD.comment_id;
  RETURN OLD;
END
$$;

CREATE TRIGGER comment_likes_counted AFTER INSERT OR DELETE ON comment_likes
  FOR EACH ROW EXECUTE FUNCTION comment_likes_count();
