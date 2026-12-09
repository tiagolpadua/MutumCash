CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `categories` ADD `seed_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `categories_seed_key_unique` ON `categories` (`seed_key`);