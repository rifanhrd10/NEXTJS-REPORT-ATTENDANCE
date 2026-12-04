-- Keep historical requests and audit rows, but remove their live roster restrictions.
DROP TRIGGER IF EXISTS `roster_active_swap_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `roster_active_swap_delete`;
