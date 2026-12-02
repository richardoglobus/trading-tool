CREATE TABLE `workspace_state` (
	`owner` varchar(320) NOT NULL,
	`payload` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `workspace_state_owner` PRIMARY KEY(`owner`)
);
