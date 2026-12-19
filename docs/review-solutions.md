# Musterlösung und Kodierinformation im Booklet-Review

Refs #228, #238, #285 und #310.

## Darstellung je Arbeitspaket

Personen mit Berechtigung zur Review-Verwaltung wählen unter **Review** →
**Vorbereitung** → **Kodierung in der Prüfansicht** die **Darstellung der Kodierung**.
**Review-Konfiguration speichern** übernimmt die Auswahl für alle Testhefte des
Arbeitspakets. Beim nächsten Öffnen gilt sie für alle Review-Teilnehmenden.

| Auswahl | Wirkung |
| --- | --- |
| Keine Kodierung anzeigen | Der Kodierbereich entfällt. Die Musterlösung lässt sich weiterhin einblenden. |
| Kompakte Kodierung anzeigen | Fachliche Hinweise, Anweisungen und Teilpunkte stehen im Vordergrund. |
| Vollständige Kodierung anzeigen | Die bisherige Ansicht mit Herkunft, Vorverarbeitung und Regeln bleibt erhalten. Dies ist der Standard für Pakete ohne Auswahl. |

Die Einstellung ändert nur die Darstellung im Testheft-Review. Das Kodierschema,
die Auswertung, der Item-Explorer und die Kommentarziele bleiben unverändert.

### Kompakte Ansicht

Die Anzeige richtet sich nach der einzelnen Kodiervariable. Bei manueller oder
gemischter Kodierung bleiben die Code-Bezeichnungen auch dann sichtbar, wenn
Studio nur einen allgemeinen Hinweis oder eine Anweisung zu einem einzigen Code
enthält. Fehlt die Angabe zum Kodiermodell, genügt dafür eine solche Anweisung.
Bei manuell bewerteten Sammelvariablen bleiben die Bezeichnungen auch ohne
Kodiermodell und ohne Anweisung sichtbar.
Eine Anweisung zu Code 0 bleibt auch bei automatischer Auswertung sichtbar.
Bei Teilpunkten erscheinen die Punkte je Bewertungsstufe. Auch drei oder mehr
unterschiedliche Punktwerte mit eigenen Code-Bezeichnungen zählen als Abstufung.
Fehlt bei einem Treffer oder beim automatischen Restcode der Punktwert,
zeigt die Ansicht die von der Auswertung vergebenen 0 Punkte.
Bei manueller oder gemischter Kodierung kann eine eigene
Anweisung für eine Stufe deren Regeln ersetzen. Bei einem gemeinsamen Hinweis
bleiben die Regeln der einzelnen Stufen sichtbar.

Identische Anweisungen erscheinen je Variable einmal. Steht derselbe Hinweis
bei der Variable und bei allen Codes, erscheint er über den Codes. Teilen sich
einzelne Codes eine Anweisung, verweisen die weiteren Codes auf den ersten.
Ein zusätzlicher allgemeiner Hinweis bleibt erhalten. Der Vergleich berücksichtigt
Hoch- und Tiefstellungen, Formeln, Absatz- und Zeilenumbrüche sowie die
Gliederung und Nummerierung von Listen. Schriftgröße und Fettschrift spielen
dabei keine Rolle. So bleiben 10² und 102 unterscheidbar, ebenso ein Eintrag
„New York“ und zwei Einträge „New“ und „York“. Bei IQB-Formeln ohne sichtbaren
Inhalt oder mit zwischengespeicherter KaTeX-Darstellung erscheint der
hinterlegte LaTeX-Ausdruck einmal als Text.

**Siehe Musterlösung** erscheint erst, wenn der Player bereit ist und die Lösung
für die jeweilige Variable in der aktuellen Ansicht darstellen kann.
Bei bedingt oder verzögert eingeblendeten Antwortfeldern bleiben die Regeln
auch dann lesbar, wenn der Player eine Lösung vorgeben kann. Das gilt auch
für Summen, sobald eines ihrer Antwortfelder betroffen ist. Die Aufgabe
behält ihre Sichtbarkeitsbedingungen. Die Suche
findet diesen Verweis und den sichtbaren Text der Anweisungen auch über
Formatierungen und geschützte Leerzeichen hinweg. Ausgeblendete Antworten
liefern keine Treffer.
Fehlen für eine richtige Antwort eine eigene Anweisung und eine darstellbare
Lösung, erscheinen die verfügbaren Regeln mit allen Antwortalternativen.
Leere Zeilen zwischen Textalternativen gelten nicht als zusätzliche Antwort.
Eine leere Pflichtbedingung in einer UND-Verknüpfung wird gekennzeichnet.
Die anderen Bedingungen allein reichen dann für die automatische Bewertung
nicht aus. Bei ungültigen Zahlenalternativen zeigt die Ansicht einen Hinweis
und verzichtet für diese Variable auf die Vorgabe im Player. Eine leere
Zahlenalternative kann bei der Auswertung auch die Zahl 0 zulassen.
Bei regulären Ausdrücken weist die Ansicht darauf hin, wenn eine leere
Alternative jeden nicht leeren Text zulässt.
Unsichtbare Zeichen allein gelten als leere Anweisung. Bei rein automatischer
Kodierung bleiben die Regeln auch dann sichtbar, wenn zu einer mehrdeutigen
Lösung ein Hinweis hinterlegt ist. Leere Platzhalter für die manuelle Kodierung
entfallen. Bei Listen steht dabei, ob die Bedingung für jeden Eintrag, für
mindestens einen Eintrag, für eine bestimmte Position, die Anzahl oder die
Summe der Einträge gilt. Wird die Liste vor der Bewertung sortiert, beziehen
sich die Positionen auf die sortierte Liste. Fehlt eine geforderte Position
in einer kürzeren Liste, prüft die Auswertung jede Bedingung an beliebiger
Stelle der Liste.
Ausdrückliche Ausnahmen bleiben neben diesen Regeln auch bei allgemeinen oder
codespezifischen Hinweisen sichtbar. Das gilt auch für Null-Punkte-Regeln mit
eigener Code-Bezeichnung. Gilt etwa der Bereich von −5 bis 5 mit
Ausnahme der 0, erscheint auch die Ausschlussregel für 0.
Es gibt keinen Schalter zum Wechsel in die vollständige Ansicht.

## Musterlösung im Aufgabenplayer

Mit **Musterlösung anzeigen** wird eine aus dem Kodierschema ableitbare Lösung
im Aufgabenplayer eingeblendet. Ist die Kodierung für das Arbeitspaket sichtbar,
öffnet sich dabei der Bereich **Kodierung**. Der ausgewählte
Reiter und begonnene Kommentare bleiben erhalten. Beim Ausblenden
werden die zuvor vom Player gemeldeten eigenen Eingaben und die aktuelle Seite
wiederhergestellt. Eingaben im Lösungsmodus verändern diesen vorherigen Stand
nicht. Bei noch nicht gemeldeten Eingaben wartet die Umschaltung auf einen
aktuellen Antwortstand des Players. Dies gilt auch nach abgeschlossenen
Ziehbewegungen, die kein normales Eingabeereignis auslösen. Bleibt die Meldung
aus, bleibt der eigene Player erhalten und die Oberfläche bietet einen erneuten
Versuch an.
Abschließende Entlademeldungen werden nur über die genaue Fenster- und
Sitzungskennung des bisherigen Players übernommen. ISO-Zeitstempel und
numerische Millisekunden-Zeitstempel werden unterstützt.

Ein Aufgabenwechsel beendet den Lösungsmodus und verwirft den lokalen
Antwortpuffer der vorherigen Aufgabe. Es werden keine Antworten gespeichert.
Die Druckansichten von ASPECT berücksichtigen keine Antwortwerte. Daher ist
der Musterlösungs-Schalter dort deaktiviert. Ein Wechsel in die Druckansicht
beendet den Lösungsmodus; Druckzustände überschreiben keine eigenen Antworten.

Die Ableitung verwendet denselben konservativen Resolver wie der Item-Explorer:
Ein ausdrücklich markierter FULL_CREDIT-Code, eine eindeutig darstellbare Antwort
und eine erfolgreiche Rückprüfung mit dem Kodierschema sind erforderlich.
Zusätzlich wird die Kombination der Teilantworten für die ganze Aufgabe geprüft.
Widersprüchliche Antworten werden nicht eingeblendet. Die Originaldefinition und
ihre Sichtbarkeitsbedingungen bleiben aktiv.

Bei unterstützten Drag-and-drop-Aufgaben werden die Paletten und Zielfelder
gemeinsam vorbereitet. Ein verschobenes Objekt wird aus seiner Palette entfernt;
ausdrücklich kopierbare Objekte bleiben dort verfügbar. Auch über mehrere
Kodiervariablen hinweg darf ein nicht kopierbares Objekt nur einmal belegt werden.
Einzel- und Summenvariablen mit derselben Listenantwort werden zusammengeführt.
Widersprüchliche Belegungen verhindern die Vorgabe. Beim Ausblenden
der Musterlösung wird der vollständige vorherige eigene Zustand wiederhergestellt.

Nicht alle Antwortformate erlauben eine sichere automatische Vorgabe. Bei einer
teilweise ableitbaren Lösung erhalten Teilnehmende einen Hinweis. Die vollständige
Ansicht nennt zusätzlich die Anzahl der unterstützten Kodiervariablen und die
übrigen Variablen. Im Lösungsmodus werden ausschließlich die geprüften Antworten
vorgegeben. Ist keine eindeutige Lösung verfügbar, erscheint ein Hinweis und
der Player behält den aktuellen Stand.

Bei **Optionsfeldern im Lückentext** markiert ASPECT die eindeutig ermittelte
Option in jeder unterstützten Lücke. Beim Ausblenden kehrt die eigene Auswahl
zurück. Zuvor leere Lücken bleiben leer. Für eigenständige Schaltflächengruppen
bleibt die Kodierinformation maßgeblich, da der Player dort die vorgegebene
Antwort nicht zuverlässig anzeigt.

## Bedienung bei sichtbarer Kodierung

Mit **Kodierung anzeigen** lässt sich der standardmäßig geschlossene Bereich unabhängig
von den Reitern **Kommentare** und **Metadaten** öffnen. Kodierung und Kommentare
sind gleichzeitig sichtbar und auf großen Bildschirmen getrennt scrollbar. Auf
schmalen Bildschirmen stehen sie untereinander; die Kodierung behält eine begrenzte
Scrollfläche. **Kodierung ausblenden** schließt nur die Kodierinformation und erhält
Kommentarentwürfe und den eingegebenen Suchbegriff.
Beim Einblenden bleibt das zuletzt verwendete Kommentarfeld auch mit Kategorie-
und Gruppenauswahl sichtbar. Falls nötig, wird die Scrollposition nach der
Layoutänderung angepasst; der Fokus bleibt auf der betätigten Schaltfläche.

Die vollständige Ansicht zeigt Variablen-ID und Bezeichnung, Herkunft und
Vorverarbeitung, allgemeine Variablenanweisungen, Code-Bezeichnungen, Punkte,
manuelle Kodieranweisungen und ausgeschriebene Regeln einschließlich ihrer
Verknüpfung. Manuelle Texte bleiben auch bei Kodiervariablen mit Alias erhalten.
Die Suche berücksichtigt die angezeigten Texte und Regeln. Die bestehende natürliche
Sortierung und das Ausblenden von Audio-/Video-Variablen bleiben bestehen.

Die automatisierte Prüfung verwendet synthetische Antwortdefinitionen und
Kodierschemata. Komponententests prüfen das Puffern inkrementeller Antwortteile,
Zeitstempel, veraltete Sitzungen, ausstehende Antwortmeldungen, abschließende
Entlademeldungen, Druckansichten, Wiederherstellung und Aufgabenwechsel. Die
Browserprüfung deckt den Booklet-Ablauf einschließlich offener Antwortformate,
Teilmusterlösung und mobiler Anzeige in Chromium, Firefox und WebKit ab.
