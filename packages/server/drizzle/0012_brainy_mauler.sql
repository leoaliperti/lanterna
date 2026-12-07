ALTER TABLE `campaign_member` ADD `role` text DEFAULT 'player' NOT NULL;--> statement-breakpoint
-- Backfill: finora il GM di una campagna era l'account admin. Chi è admin e membro diventa GM di quella campagna,
-- così nulla cambia per chi già giocava.
UPDATE `campaign_member` SET `role` = 'gm' WHERE `user_id` IN (SELECT `id` FROM `user` WHERE `role` = 'admin');--> statement-breakpoint
-- Chi ha creato la campagna ne è GM anche se nel frattempo è stato declassato a giocatore (solo admin creano campagne).
UPDATE `campaign_member` SET `role` = 'gm' WHERE EXISTS (SELECT 1 FROM `campaign` AS c WHERE c.`id` = `campaign_member`.`campaign_id` AND c.`created_by` = `campaign_member`.`user_id`);
