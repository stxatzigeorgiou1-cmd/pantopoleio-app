Λήξεις & Παραλαβές (PWA MVP)
==========================

Τι κάνει:
- Scan barcode με κάμερα (ZXing)
- OCR ημερομηνία λήξης (Tesseract.js) + αυτόματη ανάλυση (DD/MM/YYYY ή MM/YYYY)
- Αποθήκευση offline (IndexedDB)
- Sync στο Supabase (προαιρετικό) όταν έχει internet
- Φίλτρα: λήγουν σε 7 / 30 / ληγμένα

Περιορισμός (ειλικρινά):
- Το OCR σε browser δεν είναι τόσο "σίγουρο" όσο Android ML Kit. Θα δουλεύει, αλλά θέλει καλό φωτισμό.
- Αν θες 100% σταθερότητα σε dot-matrix, το Android app είναι καλύτερο.

---
1) ΠΩΣ ΤΟ ΤΡΕΧΕΙΣ

Α) Τοπικά (στο PC) για δοκιμή:
- Θέλει να τρέχει από "server" (όχι απλό άνοιγμα file://)
- Αν έχεις Python:
  python -m http.server 8080
  και ανοίγεις: http://localhost:8080/pantry-pwa/

Β) Online (εύκολο):
- Βάλε το folder σε οποιοδήποτε static host (Netlify, Vercel, GitHub Pages, Tiiny Host κλπ.)
- Στο Android/Chrome -> "Προσθήκη στην αρχική οθόνη".

---
2) SUPABASE (προαιρετικό)

Αν θες sync:
- Αντιγράφεις config.example.js -> config.js
- Βάζεις SUPABASE_URL και SUPABASE_ANON_KEY.

MVP πίνακας στο Supabase (SQL):

create table if not exists public.expiry_entries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  barcode text not null,
  product_name text,
  category text,
  supplier text,
  expiry_date date not null,
  expiry_precision text not null check (expiry_precision in ('DAY','MONTH')),
  qty integer not null check (qty > 0),
  note text
);

(Για multi-user/roles/offline σωστό, θέλει το μεγαλύτερο setup που συζητήσαμε.)

---
3) EMAIL ΕΙΔΟΠΟΙΗΣΕΙΣ

Το PWA δεν στέλνει email μόνο του.
Για email alerts θες backend job (Supabase Edge Function ή άλλο) που διαβάζει expiry_entries
και στέλνει email.

---
Αν θες, στο επόμενο βήμα:
- το κάνω να στέλνει data στο Supabase με RLS (πολλαπλοί χρήστες)
- και να έχει admin panel για recipients.
