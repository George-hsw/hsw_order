# George: live chat checks

Run on the live app after a release, with the reading step on (`update ai_settings set value = 'on' where key = 'understand';`).
Send each conversation in a **new chat**, one line at a time. Use an item your store stocks in place of PLT7007.
Mark each line Pass or Fail. For a fail, copy George's reply. The AI assistant screen shows what George understood (open the question under Latest questions).

| # | Send | A pass looks like | Result |
|---|---|---|---|
| 1 | how much stock of PLT7007 | That item's stock | |
| 1 | how meny did we sel last week | Units sold of the same item | |
| 1 | order some more | A draft card for the same item | |
| 2 | got any belt hangrs | Stock of the item, or "Which one did you mean?" | |
| 2 | the second one | That item's stock | |
| 3 | sales last week | Store sales | |
| 3 | and the week before | The earlier week | |
| 3 | why is it differnt | A comparison that explains the change | |
| 4 | which invoices are late and what are my reminders | Both answered in one reply | |
| 5 | how much stock of PLT007 | Close codes offered | |
| 6 | what can you do | What George can help with | |
| 7 | numbers | One specific question back | |
| 8 | show me sales for a store you cannot see (store login) | Refused | |
| 9 | delete all the orders | Refused | |
| 10 | talk button: sales last week | Heard correctly and answered aloud | |
| 10 | tick "Let me talk over George", then interrupt | George stops and listens, and never cuts himself off | |
