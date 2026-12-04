-- A driver who taps "Reject" on a pool order still sees it, at the bottom of their pool, and
-- can take it later. Only orders taken off a driver (released by the admin, or a run they
-- gave back) stay hidden from that driver for a while. This marks which declines are rejects.
ALTER TABLE batch_declines
  ADD COLUMN in_pool boolean NOT NULL DEFAULT false;
