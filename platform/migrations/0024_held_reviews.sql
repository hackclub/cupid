-- A reviewer who sends a ship to an admin, or reports it as possible fraud,
-- did some of the work too: their hold waits as a review ('held', with the
-- kind and the reason in draft), which the admin grades when they send the
-- ship back to the reviewers or decide it themselves (src/reviews.js).
-- sent_decision is then 'released' when the ship went back to the queue.
ALTER TABLE reviews DROP CONSTRAINT reviews_decision_check;
ALTER TABLE reviews ADD CONSTRAINT reviews_decision_check CHECK (decision IN ('approved', 'rejected', 'held'));
