-- ============================================================
-- TAG ICONS
--   Optional icon per tag, stored as the same SF Symbol name the category icon
--   picker uses (web maps it to lucide via iconMap). Null = plain colored chip.
--   Additive and nullable, so existing clients (iOS) keep working unchanged.
-- ============================================================

alter table tags add column if not exists icon text;
