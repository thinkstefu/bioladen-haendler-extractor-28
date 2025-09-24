# Bioladen Händler Extractor (v4.1.0)

**Warum diese Version?**  
- Einheitliche, _funktionierende_ Methode beibehalten (1x Seite, PLZ über URL `searchplz` + `distance=50`, Tabs: Bioläden/Marktstände/Lieferservice, Modals auslesen).
- Browser-Probleme gelöst: eigenes `Dockerfile` mit `apify/actor-node-playwright-chrome:20`.
- Parser robuster: Name & Website werden zuverlässig gefüllt, Adresse sauber getrennt, Dedupe pro Lauf.
- Migration-safe: Datensätze werden sofort in Dataset geschrieben.

## Input (optional)
```json
{ "zips": ["20095","80331","50667","60311","70173"] }
```
Ohne Input wird `plz_full.json` genutzt.

## Output-Felder
- name, strasse, plz, ort, telefon, email, webseite, kategorie, quelle_plz
