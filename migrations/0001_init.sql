-- Ο Μάγος: schema + seed (Greek menu). Idempotent — safe to re-run.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  default_address TEXT,
  role TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL, -- 'base' | 'sweet' | 'savory' | 'extra'
  price_cents INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Ready-made catalog items (κρέπες, σάντουιτς, πατάτες, ποτά...)
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,      -- offers|sandwich|savory_crepe|sweet_crepe|byo|dips|fries|burgers|juices|soft|drinks
  subcategory TEXT,            -- e.g. 'Κανονική' | 'Mini' | 'Έτοιμα Σάντουιτς' | 'Φτιάξε το Δικό σου'
  description TEXT,
  price_cents INTEGER NOT NULL DEFAULT 0,
  original_price_cents INTEGER,-- for offers (strikethrough price)
  active INTEGER NOT NULL DEFAULT 1,
  recommended INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  fulfillment_type TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT,
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL DEFAULT 'pending',
  notes TEXT,
  subtotal_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  stripe_session_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  crepe_name TEXT NOT NULL,
  base_id TEXT,
  ingredients_json TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_cents INTEGER NOT NULL,
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE TABLE IF NOT EXISTS order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_history_order ON order_status_history(order_id);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_products_cat ON products(category);

-- ---------------------------------------------------------------------------
-- Cleanup: remove seeds from the older (English) version of the menu, if the
-- local database was created before the Greek catalog. Old orders keep their
-- item snapshots, so nothing user-visible is lost.
-- ---------------------------------------------------------------------------

DELETE FROM ingredients WHERE id IN (
  'base-classic','base-buckwheat','base-wholewheat',
  'sweet-nutella','sweet-banana','sweet-strawberry','sweet-whipped',
  'sweet-honey','sweet-caramel','sweet-lemonsugar','sweet-icecream',
  'savory-ham','savory-emmental','savory-egg','savory-mushroom',
  'savory-spinach','savory-chicken','savory-tomato','savory-avocado',
  'extra-cheese','extra-sauce'
);
UPDATE users SET name = 'Ο Μάγος' WHERE id = 'owner-0001' AND name = 'Shop Owner';

-- ---------------------------------------------------------------------------
-- Seed: υλικά για "Φτιάξε τη δική σου κρέπα"
-- ---------------------------------------------------------------------------

INSERT OR IGNORE INTO ingredients (id, name, category, price_cents, active, sort_order) VALUES
  -- Βάσεις
  ('base-almyri',    'Αλμυρή Κρέπα (Κανονική)', 'base', 300, 1, 1),
  ('base-glykia',    'Γλυκιά Κρέπα (Κανονική)', 'base', 300, 1, 2),
  ('base-omeleto',   'Ομελετοκρέπα (Κανονική)', 'base', 300, 1, 3),
  -- Γλυκά υλικά
  ('sw-sokolata',    'Σοκολάτα',                'sweet', 80, 1, 1),
  ('sw-leyki',       'Λευκή Σοκολάτα',          'sweet', 80, 1, 2),
  ('sw-ygeias',      'Σοκολάτα Υγείας',         'sweet', 80, 1, 3),
  ('sw-banana',      'Μπανάνα',                 'sweet', 60, 1, 4),
  ('sw-fraoules',    'Φρέσκιες Φράουλες',       'sweet', 90, 1, 5),
  ('sw-biskoto',     'Μπισκότο',                'sweet', 50, 1, 6),
  ('sw-bueno',       'Kinder Bueno',            'sweet', 120, 1, 7),
  ('sw-lotus',       'Lotus',                   'sweet', 90, 1, 8),
  ('sw-karamela',    'Καραμέλα με Αλάτι',       'sweet', 80, 1, 9),
  ('sw-meli',        'Μέλι',                    'sweet', 60, 1, 10),
  ('sw-fystiko',     'Φυστικοβούτυρο',          'sweet', 80, 1, 11),
  ('sw-amygdalo',    'Αμύγδαλο',                'sweet', 60, 1, 12),
  ('sw-karydia',     'Καρύδια',                 'sweet', 60, 1, 13),
  ('sw-stafides',    'Σταφίδες',                'sweet', 40, 1, 14),
  ('sw-kanela',      'Κανέλα',                  'sweet', 20, 1, 15),
  ('sw-santigi',     'Σαντιγί',                 'sweet', 60, 1, 16),
  -- Αλμυρά υλικά
  ('sv-gouda',       'Τυρί Gouda',              'savory', 70, 1, 1),
  ('sv-feta',        'Φέτα',                    'savory', 80, 1, 2),
  ('sv-cheddar',     'Cheddar',                 'savory', 80, 1, 3),
  ('sv-philadelphia','Τυρί Philadelphia',       'savory', 80, 1, 4),
  ('sv-zampon',      'Ζαμπόν',                  'savory', 80, 1, 5),
  ('sv-bacon',       'Μπέικον',                 'savory', 90, 1, 6),
  ('sv-galopoula',   'Γαλοπούλα',               'savory', 80, 1, 7),
  ('sv-loukaniko',   'Λουκάνικο Χωριάτικο',     'savory', 90, 1, 8),
  ('sv-kotopoulo',   'Κοτόπουλο Φιλέτο',        'savory', 120, 1, 9),
  ('sv-kotoboukies', 'Κοτομπουκιές',            'savory', 110, 1, 10),
  ('sv-ntomata',     'Ντομάτα',                 'savory', 40, 1, 11),
  ('sv-manitaria',   'Μανιτάρια',               'savory', 60, 1, 12),
  ('sv-piperia',     'Πιπεριά',                 'savory', 40, 1, 13),
  ('sv-kalampoki',   'Καλαμπόκι',               'savory', 40, 1, 14),
  ('sv-elies',       'Ελιές',                   'savory', 40, 1, 15),
  ('sv-patatakia',   'Πατατάκια',               'savory', 50, 1, 16),
  ('sv-aygo',        'Αυγό',                    'savory', 70, 1, 17),
  -- Σως & Έξτρα
  ('ex-mayoneza',    'Σως Μαγιονέζα',           'extra', 30, 1, 1),
  ('ex-moustarda',   'Σως Μουστάρδα',           'extra', 30, 1, 2),
  ('ex-ketsap',      'Κέτσαπ',                  'extra', 30, 1, 3),
  ('ex-bbq',         'Σως BBQ',                 'extra', 30, 1, 4),
  ('ex-giaourti',    'Σως Γιαουρτιού',          'extra', 40, 1, 5),
  ('ex-tyri',        'Έξτρα Τυρί',              'extra', 70, 1, 6),
  ('ex-sokolata',    'Έξτρα Σοκολάτα',          'extra', 80, 1, 7);

-- ---------------------------------------------------------------------------
-- Seed: έτοιμα προϊόντα (από τον κατάλογο του καταστήματος)
-- ---------------------------------------------------------------------------

INSERT OR IGNORE INTO products (id, name, category, subcategory, description, price_cents, original_price_cents, active, recommended, sort_order) VALUES
  -- SUPER Προσφορές
  ('of-1', '1 Mini Κρέπα με Τυρί - Ζαμπόν - Μπέικον - Ντομάτα - Μανιτάρια - Μαγιονέζα + 1 Κρέπα Σοκολάτα', 'offers', NULL, NULL, 680, 790, 1, 0, 1),
  ('of-2', '1 Κρέπα Mini Σοκολάτα - Μπισκότο + 1 Chicken Burger', 'offers', NULL, NULL, 640, 690, 1, 0, 2),

  -- Σάντουιτς - Hot Dog
  ('sh-hotdog',   'Hot Dog', 'sandwich', 'Έτοιμα Σάντουιτς', 'Hot Dog με λουκάνικο Φρανκφούρτης 22cm, κέτσαπ, μουστάρδα', 350, NULL, 1, 0, 1),
  ('sh-special',  'Hot Dog Special', 'sandwich', 'Έτοιμα Σάντουιτς', NULL, 500, NULL, 1, 1, 2),
  ('sh-bazookas', 'Μπαζούκας Σάντουιτς 24cm', 'sandwich', 'Έτοιμα Σάντουιτς', NULL, 750, NULL, 1, 1, 3),
  ('sh-psomaki-b','Ψωμάκι Μπαζούκας με Ομελέτα και Υλικά Επιλογής 24cm', 'sandwich', 'Φτιάξε το Δικό σου', NULL, 270, NULL, 1, 0, 4),
  ('sh-psomaki-k','Ψωμάκι Σάντουιτς Κλασικό', 'sandwich', 'Φτιάξε το Δικό σου', NULL, 150, NULL, 1, 0, 5),

  -- Έτοιμες Κρέπες Αλμυρές — Κανονική
  ('ca-pizza-k',   'Pizza Κρέπα (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 750, NULL, 1, 0, 1),
  ('ca-alfavitix-k','Αλμυρή Κρέπα «ΑΛΦΑΒΗΤΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', 'Με τυρί, κοτομπουκιές από φιλέτο, πατατάκια, σως', 700, NULL, 1, 0, 2),
  ('ca-asterix-k', 'Αλμυρή Κρέπα «ΑΣΤΕΡΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 760, NULL, 1, 0, 3),
  ('ca-dryides-k', 'Αλμυρή Κρέπα «ΔΡΥΙΔΕΣ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 900, NULL, 1, 0, 4),
  ('ca-intefix-k', 'Αλμυρή Κρέπα «ΙΝΤΕΦΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 750, NULL, 1, 0, 5),
  ('ca-kaisara-k', 'Αλμυρή Κρέπα «ΚΑΙΣΑΡΑ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 790, NULL, 1, 0, 6),
  ('ca-kakofonix-k','Αλμυρή Κρέπα «ΚΑΚΟΦΩΝΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 670, NULL, 1, 0, 7),
  ('ca-kotoboukix-k','Αλμυρή Κρέπα «ΚΟΤΟΜΠΟΥΚΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 650, NULL, 1, 0, 8),
  ('ca-mathousalix-k','Αλμυρή Κρέπα «ΜΑΘΟΥΣΑΛΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 800, NULL, 1, 0, 9),
  ('ca-ovelix-k',  'Αλμυρή Κρέπα «ΟΒΕΛΙΞ» (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 760, NULL, 1, 0, 10),
  ('ca-mastelo-k', 'Μαστελόκρεπα (Κανονική)', 'savory_crepe', 'Κανονική', NULL, 630, NULL, 1, 0, 11),
  -- Έτοιμες Κρέπες Αλμυρές — Mini
  ('ca-pizza-m',   'Pizza Κρέπα (Mini)', 'savory_crepe', 'Mini', NULL, 490, NULL, 1, 0, 21),
  ('ca-alfavitix-m','Αλμυρή Κρέπα «ΑΛΦΑΒΗΤΙΞ» (Mini)', 'savory_crepe', 'Mini', 'Με τυρί, κοτομπουκιές από φιλέτο, πατατάκια, σως', 470, NULL, 1, 0, 22),
  ('ca-asterix-m', 'Αλμυρή Κρέπα «ΑΣΤΕΡΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 490, NULL, 1, 0, 23),
  ('ca-dryides-m', 'Αλμυρή Κρέπα «ΔΡΥΙΔΕΣ» (Mini)', 'savory_crepe', 'Mini', NULL, 600, NULL, 1, 0, 24),
  ('ca-intefix-m', 'Αλμυρή Κρέπα «ΙΝΤΕΦΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 490, NULL, 1, 0, 25),
  ('ca-kaisara-m', 'Αλμυρή Κρέπα «ΚΑΙΣΑΡΑ» (Mini)', 'savory_crepe', 'Mini', NULL, 510, NULL, 1, 0, 26),
  ('ca-kakofonix-m','Αλμυρή Κρέπα «ΚΑΚΟΦΩΝΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 450, NULL, 1, 0, 27),
  ('ca-kotoboukix-m','Αλμυρή Κρέπα «ΚΟΤΟΜΠΟΥΚΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 450, NULL, 1, 0, 28),
  ('ca-mathousalix-m','Αλμυρή Κρέπα «ΜΑΘΟΥΣΑΛΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 550, NULL, 1, 0, 29),
  ('ca-ovelix-m',  'Αλμυρή Κρέπα «ΟΒΕΛΙΞ» (Mini)', 'savory_crepe', 'Mini', NULL, 490, NULL, 1, 0, 30),
  ('ca-mastelo-m', 'Μαστελόκρεπα (Mini)', 'savory_crepe', 'Mini', NULL, 430, NULL, 1, 0, 31),

  -- Έτοιμες Κρέπες Γλυκές — Κανονική
  ('cg-dubai-k',   'Γλυκιά Κρέπα Dubai (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 650, NULL, 1, 0, 1),
  ('cg-lotus-k',   'Γλυκιά Κρέπα Lotus (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 480, NULL, 1, 0, 2),
  ('cg-dipli-k',   'Γλυκιά Κρέπα Διπλή Σοκολάτα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 400, NULL, 1, 0, 3),
  ('cg-leyki-k',   'Γλυκιά Κρέπα Λευκή Σοκολάτα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 460, NULL, 1, 0, 4),
  ('cg-bougatsa-k','Γλυκιά Κρέπα Μπουγάτσα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 400, NULL, 1, 0, 5),
  ('cg-sokolata-k','Γλυκιά Κρέπα Σοκολάτα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 350, NULL, 1, 0, 6),
  ('cg-karamela-k','Γλυκιά Κρέπα Σοκολάτα με Καραμέλα και Αλάτι (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 510, NULL, 1, 0, 7),
  ('cg-portokali-k','Γλυκιά Κρέπα Σοκολάτα Πορτοκάλι (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 460, NULL, 1, 0, 8),
  ('cg-ygeias-k',  'Γλυκιά Κρέπα Σοκολάτα Υγείας (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 460, NULL, 1, 0, 9),
  ('cg-ygeias-kar-k','Γλυκιά Κρέπα Σοκολάτα Υγείας - Καραμέλα με Αλάτι (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 620, NULL, 1, 0, 10),
  ('cg-ygeias-por-k','Γλυκιά Κρέπα Σοκολάτα Υγείας - Σοκολάτα Πορτοκάλι (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 620, NULL, 1, 0, 11),
  ('cg-marnier-k', 'Γλυκιά Κρέπα Σοκολάτα-Gr Marnier-Καρύδια-Σταφίδες-Αμύγδαλο (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 550, NULL, 1, 0, 12),
  ('cg-bueno-k',   'Γλυκιά Κρέπα Σοκολάτα-Kinder Bueno (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 500, NULL, 1, 0, 13),
  ('cg-leyki2-k',  'Γλυκιά Κρέπα Σοκολάτα-Λευκή Σοκολάτα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 510, NULL, 1, 0, 14),
  ('cg-lmb-k',     'Γλυκιά Κρέπα Σοκολάτα-Λευκή Σοκολάτα-Μπισκότο-Μπανάνα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 610, NULL, 1, 0, 15),
  ('cg-banana-k',  'Γλυκιά Κρέπα Σοκολάτα-Μπανάνα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 400, NULL, 1, 0, 16),
  ('cg-ban-bis-k', 'Γλυκιά Κρέπα Σοκολάτα-Μπανάνα-Μπισκότο (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 450, NULL, 1, 0, 17),
  ('cg-biskoto-k', 'Γλυκιά Κρέπα Σοκολάτα-Μπισκότο (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 400, NULL, 1, 0, 18),
  ('cg-fraoules-k','Γλυκιά Κρέπα Σοκολάτα-Φρέσκιες Φράουλες (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 450, NULL, 1, 0, 19),
  ('cg-fystiko-k', 'Γλυκιά Κρέπα Φυστικοβούτυρο - Μπανάνα - Μέλι - Αμύγδαλο - Κανέλα (Κανονική)', 'sweet_crepe', 'Κανονική', NULL, 600, NULL, 1, 0, 20),
  -- Έτοιμες Κρέπες Γλυκές — Mini
  ('cg-dubai-m',   'Γλυκιά Κρέπα Dubai (Mini)', 'sweet_crepe', 'Mini', NULL, 480, NULL, 1, 0, 31),
  ('cg-lotus-m',   'Γλυκιά Κρέπα Lotus (Mini)', 'sweet_crepe', 'Mini', NULL, 350, NULL, 1, 0, 32),
  ('cg-dipli-m',   'Γλυκιά Κρέπα Διπλή Σοκολάτα (Mini)', 'sweet_crepe', 'Mini', NULL, 310, NULL, 1, 0, 33),
  ('cg-leyki-m',   'Γλυκιά Κρέπα Λευκή Σοκολάτα (Mini)', 'sweet_crepe', 'Mini', NULL, 340, NULL, 1, 0, 34),
  ('cg-bougatsa-m','Γλυκιά Κρέπα Μπουγάτσα (Mini)', 'sweet_crepe', 'Mini', NULL, 310, NULL, 1, 0, 35),
  ('cg-sokolata-m','Γλυκιά Κρέπα Σοκολάτα (Mini)', 'sweet_crepe', 'Mini', NULL, 290, NULL, 1, 0, 36),
  ('cg-karamela-m','Γλυκιά Κρέπα Σοκολάτα με Καραμέλα και Αλάτι (Mini)', 'sweet_crepe', 'Mini', NULL, 360, NULL, 1, 0, 37),
  ('cg-portokali-m','Γλυκιά Κρέπα Σοκολάτα Πορτοκάλι (Mini)', 'sweet_crepe', 'Mini', NULL, 340, NULL, 1, 0, 38),
  ('cg-ygeias-m',  'Γλυκιά Κρέπα Σοκολάτα Υγείας (Mini)', 'sweet_crepe', 'Mini', NULL, 340, NULL, 1, 0, 39),
  ('cg-ygeias-kar-m','Γλυκιά Κρέπα Σοκολάτα Υγείας - Καραμέλα με Αλάτι (Mini)', 'sweet_crepe', 'Mini', NULL, 410, NULL, 1, 0, 40),
  ('cg-ygeias-por-m','Γλυκιά Κρέπα Σοκολάτα Υγείας - Σοκολάτα Πορτοκάλι (Mini)', 'sweet_crepe', 'Mini', NULL, 410, NULL, 1, 0, 41),
  ('cg-marnier-m', 'Γλυκιά Κρέπα Σοκολάτα-GrMarnier-Καρύδια-Σταφίδες-Αμύγδαλο (Mini)', 'sweet_crepe', 'Mini', NULL, 390, NULL, 1, 0, 42),
  ('cg-bueno-m',   'Γλυκιά Κρέπα Σοκολάτα-Kinder Bueno (Mini)', 'sweet_crepe', 'Mini', NULL, 360, NULL, 1, 0, 43),
  ('cg-leyki2-m',  'Γλυκιά Κρέπα Σοκολάτα-Λευκή Σοκολάτα (Mini)', 'sweet_crepe', 'Mini', NULL, 370, NULL, 1, 0, 44),
  ('cg-lmb-m',     'Γλυκιά Κρέπα Σοκολάτα-Λευκή Σοκολάτα-Μπισκότο-Μπανάνα (Mini)', 'sweet_crepe', 'Mini', NULL, 420, NULL, 1, 0, 45),
  ('cg-banana-m',  'Γλυκιά Κρέπα Σοκολάτα-Μπανάνα (Mini)', 'sweet_crepe', 'Mini', NULL, 310, NULL, 1, 0, 46),
  ('cg-ban-bis-m', 'Γλυκιά Κρέπα Σοκολάτα-Μπανάνα-Μπισκότο (Mini)', 'sweet_crepe', 'Mini', NULL, 330, NULL, 1, 0, 47),
  ('cg-biskoto-m', 'Γλυκιά Κρέπα Σοκολάτα-Μπισκότο (Mini)', 'sweet_crepe', 'Mini', NULL, 310, NULL, 1, 0, 48),
  ('cg-fraoules-m','Γλυκιά Κρέπα Σοκολάτα-Φρέσκιες Φράουλες (Mini)', 'sweet_crepe', 'Mini', NULL, 330, NULL, 1, 0, 49),
  ('cg-fystiko-m', 'Γλυκιά Κρέπα Φυστικοβούτυρο - Μπανάνα - Μέλι - Αμύγδαλο - Κανέλα (Mini)', 'sweet_crepe', 'Mini', NULL, 410, NULL, 1, 0, 50),

  -- Φτιάξε τη δική σου κρέπα (σύνδεση με τον builder)
  ('byo-almyri',  'Αλμυρή Κρέπα (Κανονική)', 'byo', 'Κανονική', 'Διάλεξε τα υλικά σου — η τιμή ενημερώνεται ζωντανά', 300, NULL, 1, 1, 1),
  ('byo-glykia',  'Γλυκιά Κρέπα (Κανονική)', 'byo', 'Κανονική', 'Διάλεξε τα υλικά σου — η τιμή ενημερώνεται ζωντανά', 300, NULL, 1, 1, 2),
  ('byo-omeleto', 'Ομελετοκρέπα (Κανονική)', 'byo', 'Κανονική', 'Διάλεξε τα υλικά σου — η τιμή ενημερώνεται ζωντανά', 300, NULL, 1, 1, 3),

  -- Dip - Αλοιφές (όλα 0.50 €)
  ('dip-bbq',      'Dip BBQ Sauce', 'dips', NULL, NULL, 50, NULL, 1, 0, 1),
  ('dip-burger',   'Dip Burger Sauce', 'dips', NULL, NULL, 50, NULL, 1, 0, 2),
  ('dip-phil',     'Dip Philadelphia', 'dips', NULL, NULL, 50, NULL, 1, 0, 3),
  ('dip-pizza',    'Dip Pizza Sauce', 'dips', NULL, NULL, 50, NULL, 1, 0, 4),
  ('dip-loukaniko','Dip Λουκανικόσαλτσα', 'dips', NULL, NULL, 50, NULL, 1, 0, 5),
  ('dip-mayoneza', 'Dip Μαγιονέζα', 'dips', NULL, NULL, 50, NULL, 1, 0, 6),
  ('dip-ouggareza','Dip Ουγγαρέζα', 'dips', NULL, NULL, 50, NULL, 1, 0, 7),
  ('dip-rosiki',   'Dip Ρώσικη', 'dips', NULL, NULL, 50, NULL, 1, 0, 8),
  ('dip-sos',      'Dip Σως', 'dips', NULL, NULL, 50, NULL, 1, 0, 9),
  ('dip-giaourti', 'Dip Σως Γιαουρτιού', 'dips', NULL, NULL, 50, NULL, 1, 0, 10),
  ('dip-glykoksino','Dip Σως Γλυκόξινο', 'dips', NULL, NULL, 50, NULL, 1, 0, 11),
  ('dip-moustarda','Dip Σως Μουστάρδας', 'dips', NULL, NULL, 50, NULL, 1, 0, 12),
  ('dip-paprika',  'Dip Σως Πάπρικα', 'dips', NULL, NULL, 50, NULL, 1, 0, 13),
  ('dip-tyrokayteri','Dip Τυροκαυτερή', 'dips', NULL, NULL, 50, NULL, 1, 0, 14),
  ('dip-tyrosalata','Dip Τυροσαλάτα', 'dips', NULL, NULL, 50, NULL, 1, 0, 15),
  ('dip-farma',    'Dip Φάρμα', 'dips', NULL, NULL, 50, NULL, 1, 0, 16),

  -- Πατάτες
  ('pt-aples',    'Πατάτες Απλές', 'fries', NULL, NULL, 350, NULL, 1, 0, 1),
  ('pt-magos',    'Πατάτες Μάγος', 'fries', NULL, NULL, 600, NULL, 1, 0, 2),
  ('pt-loukaniko','Πατάτες με Λουκάνικο Χωριάτικο και Σως Φέτας', 'fries', NULL, NULL, 520, NULL, 1, 0, 3),
  ('pt-bacon',    'Πατάτες με Μπέικον και Λιωμένο Cheddar', 'fries', NULL, NULL, 530, NULL, 1, 0, 4),
  ('pt-tyri',     'Πατάτες με Τυρί και Σως', 'fries', NULL, NULL, 480, NULL, 1, 0, 5),

  -- Burgers
  ('bg-cheese',  'Cheeseburger', 'burgers', NULL, NULL, 400, NULL, 1, 0, 1),
  ('bg-chicken', 'Chicken Burger', 'burgers', NULL, NULL, 500, NULL, 1, 0, 2),
  ('bg-ham',     'Hamburger', 'burgers', NULL, NULL, 350, NULL, 1, 0, 3),

  -- Χυμοί
  ('ju-amita', 'Amita Motion 330ml', 'juices', NULL, NULL, 150, NULL, 1, 0, 1),

  -- Αναψυκτικά
  ('so-cocazero',  'Coca-Cola Zero 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 1),
  ('so-cocalight', 'Coca-Cola Light 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 2),
  ('so-coca',      'Coca-Cola 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 3),
  ('so-cocalight5','Coca-Cola Light 500ml', 'soft', NULL, NULL, 180, NULL, 1, 0, 4),
  ('so-coca5',     'Coca-Cola 500ml', 'soft', NULL, NULL, 180, NULL, 1, 0, 5),
  ('so-sprite',    'Sprite 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 6),
  ('so-sprite5',   'Sprite 500ml', 'soft', NULL, NULL, 180, NULL, 1, 0, 7),
  ('so-ivi-anth',  'Ήβη Πορτοκαλάδα με Ανθρακικό 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 8),
  ('so-ivi-xoris', 'Ήβη Πορτοκαλάδα Χωρίς Ανθρακικό 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 9),
  ('so-soda',      'Σόδα 330ml', 'soft', NULL, NULL, 150, NULL, 1, 0, 10),
  ('so-nero5',     'Νερό 500ml', 'soft', NULL, NULL, 50, NULL, 1, 0, 11),
  ('so-nero1',     'Νερό 1Lt', 'soft', NULL, NULL, 100, NULL, 1, 0, 12),

  -- Ποτά
  ('dr-alfa', 'Alfa Μπύρα 330ml', 'drinks', NULL, NULL, 200, NULL, 1, 0, 1),
  ('dr-fix',  'Fix Μπύρα 330ml', 'drinks', NULL, NULL, 200, NULL, 1, 0, 2);

-- ---------------------------------------------------------------------------
-- Seed: λογαριασμός ιδιοκτήτη
-- ---------------------------------------------------------------------------

INSERT OR IGNORE INTO users (id, email, password_hash, name, role) VALUES (
  'owner-0001',
  'weallphotobooth@gmail.com',
  'pbkdf2:100000:Pd5VxO4Uvj74vGuB9zLhPg:Tte_A6Qq5hcaue1WkdySLB2vZdBOyvCF6kZUhK8Q1e4',
  'Ο Μάγος',
  'owner'
);

-- ---------------------------------------------------------------------------
-- Εικόνες προϊόντων/υλικών (αποθηκεύονται στην D1, χωρίς εξωτερικές υπηρεσίες)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS images (
  entity_id TEXT PRIMARY KEY,  -- product id ή ingredient id
  mime TEXT NOT NULL,
  data_b64 TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
