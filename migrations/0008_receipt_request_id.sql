-- A receipt form sends a one-time id with every save. If the answer is lost on a poor connection
-- and the cashier taps Save again, the second request carries the same id and gets the first
-- receipt back instead of recording the payment twice.
ALTER TABLE receipts ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX receipts_request ON receipts (request_id) WHERE request_id IS NOT NULL;
