-- "Customer didn't answer - leave at door": the driver's photo of where the order was left.
ALTER TABLE files DROP CONSTRAINT files_folder_check;
ALTER TABLE files ADD CONSTRAINT files_folder_check CHECK (folder IN ('kyc', 'receipts', 'logos', 'ads', 'delivery'));

ALTER TABLE orders ADD COLUMN delivery_photo_file_id uuid REFERENCES files (id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN left_at_door boolean NOT NULL DEFAULT false;
