ALTER TABLE `workspace_audit` ADD `continuation` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `workspace_audit_events` ON `workspace_audit` (`workspace_id`,`continuation`,`at`,`id`);--> statement-breakpoint
UPDATE `workspace_audit` SET `continuation` = 1 WHERE substr(`detail`, 1, 10) = '(continua ';
