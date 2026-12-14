-- MySQL uniquement (TiDB ne gère pas les triggers ; l'API bloque déjà le cas)
USE devcommon;

DELIMITER //
CREATE TRIGGER follows_no_self
BEFORE INSERT ON follows
FOR EACH ROW
BEGIN
  IF NEW.follower_id = NEW.followed_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A user cannot follow themselves';
  END IF;
END//
DELIMITER ;
