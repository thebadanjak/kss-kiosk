# KSS Kiosk · postavljanje

Dvije Android aplikacije i web administracija koje dijele isti meni i narudžbe preko Supabasea:

| Aplikacija | Gdje | Što radi |
| --- | --- | --- |
| **KSS Kiosk** (APK) | tablet za kupce | meni, košarica, broj narudžbe |
| **KSS Blagajna** (APK) | tablet kraj blagajne | narudžbe uživo sa zvukom, označavanje „Naplaćeno”, uređivanje menija |
| **Administracija** (web) | mobitel ili računalo | uređivanje menija, cijena i fotografija s bilo kojeg mjesta |

Kupac naruči na kiosku i dobije broj (100, 101… svaki dan ispočetka). Osoblje vidi narudžbu na blagajni, prekuca je u Pelion i naplati. Fiskalni račun izdaje Pelion.

Za postavljanje treba oko sat vremena. Trebaju vam besplatni računi na **supabase.com** i **github.com**.

---

## 1. Supabase (baza i fotografije)

1. Na [supabase.com](https://supabase.com) napravite novi projekt. Regija: **Central EU (Frankfurt)**. Zapišite lozinku baze.
2. Otvorite **SQL Editor → New query**, zalijepite cijeli sadržaj datoteke `supabase/schema.sql` i kliknite **Run**. Trebali biste vidjeti „Success. No rows returned”.
3. Otvorite **Authentication → Users → Add user → Create new user**. Upišite e-mail i lozinku lokala (npr. `kss@vasadomena.hr`) i uključite **Auto Confirm User**. Tim se računom prijavljuju svi uređaji lokala.
4. U **SQL Editoru** otvorite `supabase/setup-lokal.sql`, upišite naziv lokala i e-mail iz koraka 3, pa kliknite **Run**. Rezultat treba imati jedan redak s ulogom `owner`.
5. Otvorite **Project Settings → API Keys** (na starijim projektima **Project Settings → API**) i zapišite:
   - **Project URL** (npr. `https://abcd1234.supabase.co`, piše i na početnoj stranici projekta)
   - **anon public** ključ (počinje s `eyJ…`, pod „Legacy API keys”) ili **Publishable key** (počinje s `sb_publishable_…`). Oba rade.

   Anon ključ smije biti u aplikaciji. Podatke štite pravila u bazi (RLS), pa bez prijave računom lokala nitko ništa ne vidi.

## 2. GitHub (automatska gradnja APK-a)

1. Na [github.com](https://github.com) napravite novi **privatni** repozitorij, npr. `kss-kiosk`.
2. Prenesite sve datoteke iz ove mape, **uključujući skrivenu mapu `.github`**. Najlakše je preko [GitHub Desktopa](https://desktop.github.com). Ako prenosite preko weba („Add file → Upload files”), skrivena mapa se često ne prenese. Tada je napravite ručno: **Add file → Create new file**, naziv `.github/workflows/build.yml`, i zalijepite sadržaj te datoteke.
3. Otvorite **Settings → Secrets and variables → Actions → New repository secret** i dodajte dvije tajne:
   - `KSS_SUPABASE_URL` = Project URL iz koraka 1.5
   - `KSS_SUPABASE_ANON_KEY` = anon public ključ iz koraka 1.5
4. Otvorite karticu **Actions**, odaberite **Izgradi aplikacije** i kliknite **Run workflow**. Gradnja traje 5–10 minuta.
5. Kad završi, kliknite na tu gradnju i dolje pod **Artifacts** skinite:
   - `KSS-kiosk-apk`
   - `KSS-blagajna-apk`
   - `KSS-admin-web` (web administracija)

Svaka nova promjena koju prenesete na GitHub automatski gradi nove APK-ove.

## 3. Instalacija na tablete

1. Raspakirajte skinuti ZIP i prebacite `.apk` na tablet (USB, Google Drive ili e-mail).
2. Otvorite APK na tabletu. Android će tražiti dopuštenje za instalaciju iz nepoznatih izvora, pa ga odobrite za aplikaciju kojom otvarate datoteku.
3. Pokrenite aplikaciju i prijavite se e-mailom i lozinkom lokala iz koraka 1.3. Prijava ostaje zapamćena.
4. Prvi uređaj koji se prijavi pošalje svoj meni u oblak. Svi ostali uređaji zatim preuzimaju taj meni.

**Kiosk tablet:** uključite prikvačivanje aplikacije da kupci ne mogu izaći iz aplikacije: **Postavke → Sigurnost → Prikvači aplikaciju** (na Samsungu: Biometrija i sigurnost → Ostale sigurnosne postavke). Zatim otvorite KSS Kiosk, dodirnite gumb Nedavne aplikacije, ikonu aplikacije i **Prikvači**. Za trajni kiosk način kasnije možete koristiti MDM ili aplikaciju poput Fully Kiosk.

**Blagajna tablet:** otvorite KSS Blagajna, otključajte PIN-om (početni PIN je **1234**, promijenite ga u Postavkama) i dodirnite ekran jednom da se uključi zvuk za nove narudžbe.

**Ekran:** obje aplikacije drže ekran upaljenim i rade preko cijelog zaslona.

## 4. Web administracija (mobitel)

Datoteke iz `KSS-admin-web` možete objaviti na bilo kojem hostingu. Najjednostavnije je ovako:

- **Netlify Drop:** otvorite [app.netlify.com/drop](https://app.netlify.com/drop) i povucite raspakiranu mapu. Dobit ćete adresu koju otvorite na mobitelu i prijavite se računom lokala.
- **GitHub Pages:** administracija je na adresi web stranice + `/admin/` (vidi poglavlje 5).

Administraciju možete otvoriti i na blagajni (tab Artikli, Kategorije, Opcije, Postavke).

## 5. Web stranica s narudžbom za preuzimanje

Javna stranica s jelovnikom za mobitel i računalo. Kupac odabere jela, upiše broj mobitela i vrijeme preuzimanja (najranije 15 minuta od narudžbe), a ime i napomenu po želji. Narudžba stiže na blagajnu označena kao **WEB**, uz zvučni signal. Osoblje nazove kupca, dodirne **Nazvali smo · potvrđeno**, a kod preuzimanja naplati i prekuca u Pelion.

1. **Baza:** u Supabase → SQL Editor pokrenite `supabase/web-narudzbe.sql`. Na dnu rezultata je **ID lokala**: kopirajte ga.
2. **GitHub tajna:** Settings → Secrets and variables → Actions → New repository secret: `KSS_RESTAURANT_ID` = ID iz koraka 1.
3. **Objava:** Settings → Pages → Source: **GitHub Actions**, pa u Settings → Secrets and variables → Actions → **Variables** dodajte `KSS_PAGES` = `true`. Nakon gradnje stranica je na `https://<korisnik>.github.io/kss-kiosk/`, a administracija na `.../kss-kiosk/admin/`. Vlastitu adresu (npr. `narudzbe.kss.hr`) postavite u Settings → Pages → Custom domain.
4. **Uključivanje:** na blagajni → Postavke → **Web narudžbe**: uključite primanje narudžbi i upišite radno vrijeme, radne dane, vrijeme pripreme, adresu i telefon lokala.

Jelovnik na webu je isti kao na kiosku: prikazuju se artikli koji su na jelovniku, a rasprodani su označeni i ne mogu se naručiti.

**Kupci:** kartica **Kupci** na blagajni prikazuje sve kupce s web narudžbi, prepoznate po broju telefona: broj narudžbi, potrošeni iznos, zadnju narudžbu i privolu za obavijesti. Kupca možete urediti (ime, bilješka), obrisati ili kopirati popis kao CSV za slanje obavijesti. Na kartici narudžbe piše „Novi kupac” ili „Povratni kupac · N. narudžba”.

**Prepoznavanje na webu:** mobitel kupca pamti njegov broj i ime, pa ga pri sljedećoj narudžbi pozdravi i popuni podatke. Stranica namjerno ne dohvaća ime iz baze po upisanom broju, jer bi tada svatko upisom tuđeg broja mogao saznati čije je ime. Baza ipak svaku narudžbu veže uz postojećeg kupca po broju.

**Zaštita:** cijene, dostupnost, radno vrijeme i najranije vrijeme preuzimanja provjerava baza, a ne stranica. Jedna adresa može poslati najviše 5 narudžbi u 15 minuta, a jedan broj imati najviše 3 nepotvrđene narudžbe. Ako se pojave lažne narudžbe, sljedeći korak je provjera „nisam robot” (npr. Cloudflare Turnstile).

**GDPR:** broj telefona služi za izvršenje narudžbe. Obavijesti o akcijama smiju se slati samo kupcima koji su označili privolu (stupac „Privola”). Kupac može tražiti brisanje: obrišite ga u kartici Kupci.

## Svakodnevni rad

- **Artikli:** pretraga po nazivu, „Odaberi više” za skupnu promjenu kategorije, sekundarne kategorije, opcija i vidljivosti, te „Promijeni raspored” (najprije odaberite kategoriju) za redoslijed na kiosku.
- **Početni ekran:** logo, ugrađene fotografije burgera, pommesa i Pepsija (app/img/saver) i gumb za narudžbu. U Postavkama → Početni ekran može se prebaciti na fotografije odabranih artikala ili neonsku ilustraciju. Za nove slike zamijenite datoteke u app/img/saver istog naziva (PNG/WebP s prozirnom pozadinom).
- **Redoslijed opcija:** u kartici Opcije i dodaci strelicama mijenjate redoslijed grupa i opcija.
- **Rasprodano:** na blagajni otvorite Artikli, dodirnite artikl, isključite „Dostupno za narudžbu” i spremite. Kiosk to prikaže za sekundu-dvije.
- **Nova cijena:** promijenite je u aplikaciji **i u Pelionu**, da kupac na blagajni plati isto što je vidio na kiosku.
- **Bez interneta:** kiosk i dalje prima narudžbe, s brojevima od 901 nadalje (označeni „bez veze”). Šalje ih na blagajnu čim se veza vrati. Blagajna u tom vremenu ne vidi nove narudžbe, pa kupac s brojem 9xx kaže narudžbu na blagajni.
- **Poruka na početnom ekranu:** u Postavkama upišite npr. „Danas: domaća štrudla 2,00 €”; prazno polje skriva poruku.
- **Ulaz u uređivanje na kiosku:** 5 brzih dodira na logo u gornjem lijevom kutu menija, pa PIN.
- **Stare narudžbe** (starije od 30 dana) blagajna briše automatski.

## Lokalno testiranje (nije obavezno)

```
npm install
npm run build          # dist/kiosk, dist/blagajna, dist/admin
npx http-server dist   # otvorite http://localhost:8080/kiosk/
```

Bez Supabase podataka (prazan `kss.config.json` i bez varijabli) aplikacija radi u **demo načinu** i sve sprema samo u preglednik.

APK lokalno (treba Android Studio, Java 17 i Node 20): `npm run android:kiosk` ili `npm run android:blagajna`. APK nastaje u mapi `out/`.

## Struktura

```
app/                 aplikacija (HTML, CSS, JS), jedan kod za kiosk, blagajnu i administraciju
web/                 javna web stranica s narudžbom (bez koda blagajne)
supabase/            schema.sql (tablice, pravila, fotografije), setup-lokal.sql, web-narudzbe.sql (kupci i web narudžbe)
scripts/             build-web.mjs, build-android.sh
android-template/    MainActivity (ekran upaljen, cijeli zaslon), zajednički potpisni ključ
assets/              ikone aplikacija
.github/workflows/   automatska gradnja APK-a i web administracije
```

## Napomene

- APK-ovi su potpisani razvojnim ključem iz `android-template/debug.keystore`, isti za svaku gradnju, pa se nova verzija instalira preko stare. Za Google Play ili distribuciju drugim lokalima treba napraviti vlastiti produkcijski ključ.
- Shema je spremna za više lokala (svaki lokal ima svoj meni i narudžbe). Novi lokal dodajete preko `setup-lokal.sql` s drugim e-mailom.

## 6. Zvuk nove narudžbe dok netko ne potvrdi

Kad stigne nova narudžba (s kioska ili weba), blagajna svira zvučni signal svake 4 sekunde i prikazuje traku s brojem narudžbe. Zvuk prestaje tek kad netko dodirne **Vidio sam**. Ako tablet stoji na zaključanom ekranu, i tamo se pojavljuje traka i čuje zvuk.

Potvrda se sprema u bazu, pa se zvuk gasi na svim tabletima odjednom. Za to jednom pokrenite `supabase/potvrda-vidjeno.sql` u Supabase → SQL Editor. Dok to ne napravite, potvrda radi samo na tabletu na kojem je dodirnuta.

Zvuk se gasi i kad narudžbu označite kao naplaćenu ili poništenu, odnosno kad za web narudžbu dodirnete „Nazvali smo · potvrđeno”.

## 7. Kuhinja (aplikacija KSS Kuhinja)

Treća Android aplikacija za tablet u kuhinji. Kuhar vidi samo narudžbe koje treba pripremiti:

- **kiosk i blagajna:** narudžba se pojavi čim je blagajna označi kao **Naplaćeno**
- **web narudžbe:** pojave se 30 minuta prije vremena preuzimanja, ako su potvrđene pozivom („Nazvali smo · potvrđeno”). Označene su kao „nije plaćeno”, a ranije su navedene gore pod „Web kasnije”.

Kartica narudžbe prikazuje broj, „ZA VAN / JEDE OVDJE”, koliko čeka (žuto nakon 8 min, crveno nakon 15 min), stavke s opcijama („BEZ …” crveno, dodaci zeleno) i napomenu kupca. Dodirom na stavku ona se precrta. **Počinjem** gasi zvuk, a **Gotovo ✓** miče narudžbu iz reda. Pod „Gotove” se narudžba može vratiti u red. Na blagajni se uz naplaćenu narudžbu vidi stanje: U kuhinji, U pripremi ili Kuhinja gotova.

Postavljanje:
1. Jednom pokrenite `supabase/kuhinja.sql` u Supabase → SQL Editor.
2. GitHub Actions sada gradi i `KSS-kuhinja-apk`. Instalirajte ga na tablet u kuhinji i prijavite se istim računom lokala kao blagajna.
