# Sleutel: plannen, instructies en stand van het werk

Deze tak (`claude/notes`) bevat geen code van Sleutel zelf, alleen de plannen, de regels voor de bouwers, de
hulpscripts en de verslagen van elk pakket. De code staat op `main`. Deze tak staat apart, zodat `main` schoon blijft.

Let op: de repository is openbaar. Alles op deze tak is dus voor iedereen te lezen, ook de lijsten met zwakke plekken
die nog niet opgelost zijn (zie `plan/TRIAGE.md` en `plan/BACKLOG-PLAN.md`).

## De server bijwerken

Op de server, als root, in de map van de clone:

```bash
git pull origin main
```

```bash
bash install.sh
```

De laatste regel moet `Done.` zijn. Bij `FAILED` blijft de vorige versie draaien en zeggen de regels erboven wat er
misging. De README op `main` (onder Deploy) zegt hetzelfde, met wat te doen bij `dubious ownership`.

De auto-update staat op `main` (313280b). Eén keer met de hand `git pull origin main` en `bash install.sh`; daarna
werkt de server zichzelf elk uur bij vanaf GitHub. `bash install.sh --auto-update=daily` of `=off` kiest anders.
`sleutel-update --status` zegt wat de laatste keer gebeurde.

## Wat er op `main` staat (getest)

- Update 1 (ae05fb5): de GUI-golven, de kluis (wachtwoorden en sleutels, met verhuizen vanuit Bitwarden, 1Password,
  KeePass en browsers), instellingen naar het voorbeeld van Claude en ChatGPT, het privacymasker, en de reeks
  herstelrondes.
- Update 2 (677bc55): het servergedeelte van de veilige synchronisatie, deel A. De regels zijn vastgelegd en getest,
  en de map van iemand wordt rechtgezet na een crash. Ook opgelost: chats die verdwenen als twee apparaten tegelijk
  opslaan (eerst 26 tot 29 van 60 chats kwijt bij de proef, nu geen enkele).
- README (655f295): hoe je een draaiende server bijwerkt.
- Privacymasker (562beab): er gaat niets naar een dienst als het lokale model niet alles kon nakijken (te traag,
  onbereikbaar, fout of geen bruikbaar antwoord); het antwoord zegt waarom, met Retry. Het lokale model krijgt standaard
  3 minuten, instelbaar in Instellingen › Modes › Privacy mask (1 minuut, 3 minuten, 10 minuten, zo lang als nodig).
- Te grote berichten (ab2c50a): een bericht dat niet in één verzoek past, gaat toch. Eerst gaan de bijlagen van eerdere
  berichten niet opnieuw mee, dan gaat een PDF als zijn tekst, en wat dan nog te groot is gaat in delen (begin en einde).
  Met de computer aan staat het hele bestand in /workspace/data en leest het model het daar stuk voor stuk.

Tests op 677bc55: lint 0 fouten, arch 10, unit 308, API 617, runner 445, installatie 71, browser 985 van 987
(de twee andere slagen apart telkens), sync-simulaties 81 en sync-v1 32 zonder fouten (de rest staat als todo).

## Wat half af is (eigen takken, nog niet op `main`)

| Tak | Wat | Stand |
|---|---|---|
| `claude/wip-send-place` | De verzendknop blijft op een telefoon rechts op de rij onder het invoerveld (vraag van de eigenaar, met schermafbeelding) | Op `main` (55f42f4), volledige controle groen. |
| `claude/wip-auto-update` | De server werkt zichzelf bij vanaf GitHub | Samengevoegd en op `main` (313280b). De tak blijft als geschiedenis. |
| `claude/wip-server-files` | Grote bestanden op de server per chat (2a), stap 1: de opslag in de API | Samengevoegd en op `main` (3775357). Stap 2 (pagina) en 3 (wissen met de chat, verhuizen, Instellingen) volgen; ontwerp in `plan/server-files-design.md`. |
| `claude/wip-server-files-2` | Grote bestanden op de server per chat (2a), stap 2: de pagina zet grote bijlagen versleuteld op de server en haalt ze op bij gebruik | Samengevoegd en op `main` (d8df6f0), volledige controle groen. Stap 3 (wissen met de chat, bestaande base64 verhuizen, Instellingen) volgt. |
| `claude/wip-server-files-3` | Grote bestanden op de server per chat (2a), stap 3: een chat wissen wist zijn bestanden op de server, oude bijlagen verhuizen vanzelf, Instellingen › Opslag toont wat de server bewaart | Op `main` (00017b1), volledige controle groen (een test die alleen onder zware last faalt, slaagt alleen: version.test.js). |
| `claude/wip-security-render` | Antwoorden veilig tonen | Stap 1 (6b69662, getest: een antwoord kan Sleutels eigen velden niet vervangen, prenten wachten op een klik) en stap 2 (ed411e2, pagina-beleid; niet bevestigd dat alle tests liepen). Stappen 3 tot 5 en de controles moeten nog. |
| `claude/old-fix-small`, `claude/old-solid-send`, `claude/old-fix-sync1` | Oude takken | Het bruikbare deel zit al in `main`; bewaard voor de volledigheid. |

## Wat daarna komt

In volgorde (zie `plan/STATE.md`, onderaan, en `plan/BACKLOG-PLAN.md`):

1. (Klaar: het privacymasker houdt tegen bij een fout van het lokale model.)
2. (Klaar, op `main` 313280b: auto-update. De telefoontest "Rename from the title" is opgelost in ef61b08, op `main`.)
2a. Grote bestanden niet in de opslag van de browser bewaren, maar op de server zelf, zolang de chat bestaat (en weg
   met de chat). Nu houdt de pagina de bytes van bestanden die de diensten niet lezen alleen in het geheugen, en gaan
   PDF's en prenten als base64 mee in de chat (browseropslag en sync).
   Stap 1 (de opslag in de API: /api/files, per account en chat, versleutelde stukken, weg 7 dagen na het wissen van
   de chat) is klaar en op `main` (3775357).
   Stap 2 (de pagina: bijlagen boven 256 KB gaan versleuteld naar de server, de chat houdt een verwijzing, de bytes
   komen terug voor het model, de preview, de download, het masker en de computer) is klaar en op `main` (d8df6f0).
   Stap 3 (een chat wissen wist meteen zijn bestanden op de server; bestaande base64 uit de browseropslag verhuist
   vanzelf; Instellingen › Opslag toont wat de server bewaart; een bestand dat net voor een herlaad omhoog ging, wordt
   afgemaakt of opgeruimd) is klaar en op `main` (00017b1). Ontwerp: `plan/server-files-design.md`. Nog open (klein):
   een knop om één bericht of antwoordversie met bestanden te wissen bestaat niet; `releaseFiles` staat klaar.

3. Update 3: security-render deel 1 afmaken (stappen 3 tot 5: library-hashes, previews-still, run-scripts-holds).
   Loopt: stappen 1 en 2 zijn overgezet op 00017b1 (branch `pkg-security-render-1`), workflow wf_1ed1e8e8-332.
4. Update 4: security-render deel 2 (python-frame, python-order, import-check, render-cache).
5. Updates 5 en 6: MASK-AFTER in twee delen (`tooling/pkg-args/mask-after.checked.json`).
6. De rest van SYNC: server B en C samen met de sync-pagina. Die moeten samen uitgerold worden, omdat de server vanaf
   stap s1e de huidige pagina anders antwoordt (zie `plan/SYNC-DESIGN.md`, deel 10).
7. Meerdere computers per chat, het paginagedeelte (vraag #213).
8. Een app voor Android en clients voor Linux, Windows en Mac waarmee Sleutel je toestel kan bedienen (opdrachten, muis
   en toetsenbord), alleen MET jouw toestemming.
9. Sleutel blijven verbeteren: nieuwe mogelijkheden van AI-modellen, GUI-verbeteringen, foutherstel. Daarbij: de
   wachttijden van de tests die alleen onder zware last falen robuust maken (notify.test.js:307, security.test.js:599,
   version.test.js:368 'under a dialog the notice waits').

Elk stuk wordt apart gebouwd, eerst met tests die falen, dan getest, en pas dan naar `main` geduwd. Zo kan de server
in kleine stappen bijgewerkt worden.

## Wat waar staat

| Map | Inhoud |
|---|---|
| `plan/STATE.md` | Het logboek van het hele werk: wat gedaan is, met welke testresultaten, en wat open staat. Onderaan het nieuwste. |
| `plan/BACKLOG-PLAN.md` | Het plan met de 15 herstelpakketten in 4 fasen, met per pakket de bestanden, de tests en de volgorde. |
| `plan/SYNC-DESIGN.md` | Het ontwerp van de veilige synchronisatie (server, pagina, versleuteling, upgrade, tests, bouwvolgorde). |
| `plan/SOLID-DESIGN.md` | Het ontwerp van de opdeling van de code in modules. |
| `plan/TRIAGE.md` | De bevindingen van de grote review, gesorteerd. |
| `rules/` | De regels die elke bouwer volgt: `AGENT-NOTES.md`, `FIX-RULES.md` (eerst een falende test, dan het herstel), `GUI-RULES.md` (geen functie verliezen). |
| `tooling/` | `check-all.sh` (alle tests), `make-pkg.js` en `wf-pkg.js` (een pakket in kleine stappen laten bouwen en controleren), `pkg-args/` (de uitgewerkte pakketten). De scripts verwijzen naar de werkmap van de vorige sessie; pas de paden aan. |
| `reports/<pakket>/REPORT.md` | Per pakket: wat gebouwd is, met welke tests, wat de controles vonden en hoe dat hersteld is. |

## Verder werken in een nieuwe sessie

Geef een nieuwe sessie op deze repository dit mee:

> Lees op de tak `claude/notes` README.md, `plan/STATE.md` (onderaan) en `rules/`. Ga verder met de eerste open stap
> onder "Wat daarna komt". Bouw in kleine stukken: eerst een test die faalt, dan het herstel, dan alle tests
> (`tooling/check-all.sh`), en pas dan naar `main`. Geen echte sleutels in tests, en nooit api.anthropic.com
> aanroepen vanuit een test.
