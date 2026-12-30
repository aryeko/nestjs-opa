-- The app's own tables. Every SQL-based contender uses them.
CREATE TABLE membership (user_id int NOT NULL, group_id int NOT NULL, PRIMARY KEY (user_id, group_id));
CREATE TABLE folder (id int PRIMARY KEY, parent_id int);
CREATE TABLE document (id int PRIMARY KEY, folder_id int NOT NULL);
CREATE TABLE folder_viewer (folder_id int NOT NULL, user_id int, group_id int);
CREATE TABLE document_viewer (document_id int NOT NULL, user_id int NOT NULL, PRIMARY KEY (document_id, user_id));
