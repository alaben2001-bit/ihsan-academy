-- 0016: صور كتالوج المتجر المعتمد (8 منتجات): ملعبان مفعّلان + 6 قادمة لاحقاً.
-- آمن للتكرار: UPDATE فقط على المعرفات الثابتة، ولا يغيّر الأسعار أو المخزون أو التفعيل.
UPDATE store_items SET image_url='/store-images/pitch-hasi.jpg', icon='⚽' WHERE id='catalog-l1-001';
UPDATE store_items SET image_url='/store-images/pitch-liteur.jpg', icon='⚽' WHERE id='catalog-l1-002';
UPDATE store_items SET image_url='/store-images/sports-kit.jpg', icon='👕' WHERE id='catalog-l2-001';
UPDATE store_items SET image_url='/store-images/sneakers.jpg', icon='👟' WHERE id='catalog-l2-002';
UPDATE store_items SET image_url='/store-images/scooter.jpg', icon='🛴' WHERE id='catalog-l2-003';
UPDATE store_items SET image_url='/store-images/controller.jpg', icon='🎮' WHERE id='catalog-l2-004';
UPDATE store_items SET image_url='/store-images/headphones.jpg', icon='🎧' WHERE id='catalog-l2-005';
UPDATE store_items SET image_url='/store-images/giftcard.jpg', icon='🎟️' WHERE id='catalog-l2-006';
