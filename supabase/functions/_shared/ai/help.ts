// How the screens work, in fixed words George says as they are. Each is what the screen really does: change the words here when the screen
// changes. The planner uses each topic's pattern to tell a how-to question from a question about figures.
export interface Help { topic: string; re: RegExp; text: string }
/** How-to answers for Labels. Each is what the screen really does: change the words here when the screen changes. */
export const LABEL_HELP: Help[] = [
  { topic: 'own item', re: /\bown items?\b|\bnot (on|in) (the |our )?(system|price list|list)\b|\b(isn'?t|is not|aren'?t) (on|in) (the |our )?(system|price list)\b|\bcustom (item|label)s?\b|\bno item (number|code)\b/i,
    text: 'For anything that is not on the system, open Labels and choose Add your own item. Type the item number, the description and the price, and how many labels. It joins the list marked Own item, where you can edit or remove it, and it prints like any other label. An item number that is already on the system is not accepted: find that item in the search instead.' },
  { topic: 'price updates', re: /\bprice (updates?|changes?)\b|\bsend(ing)?\b[^.?]*\blabels?\b[^.?]*\bstores?\b|\b(operations|head office)\b/i,
    text: 'When a price changes, operations sends the items to stores. Your store gets only the items it has stock of, in Labels under Price updates. Choose the label type, set how many labels you need, and print. To send a list, operations opens Labels in the Send to stores area, adds the items by hand or uploads a sheet of item numbers, chooses the stores and sends. Only the items are named: each store decides how many labels to print.' },
]
export const LABEL_HELP_GENERAL = 'To print labels, open Labels, find or scan each item and add it to the list, choose the label type and print. I can also explain adding your own item for something not on the system, and price update labels.'
/** How-to answers for quotes and invoices. */
export const QUOTE_HELP: Help[] = [
  { topic: 'customer reference', re: /\bcustomer ref(erence)?\b|\breference\b|\bpo (number|no)\b/i,
    text: 'On a tax invoice, type it in the Customer reference box under Served by. It prints on the invoice PDF beside the invoice details. Leave it blank and no line prints. Quotes and customer orders do not have the box.' },
  { topic: 'remittance', re: /\bremittance\b|\bremit\b/i,
    text: 'Every tax invoice PDF says where to send the remittance, under How to pay: the store\'s email address and the accounts receivable address. The store email comes from the store\'s details, so nothing needs typing.' },
  { topic: 'by supplier', re: /\b(supplier|vendor)s?\b/i,
    text: 'Open Documents and choose Customer orders. Type a supplier number in the Supplier box to see only the customer orders that hold an item from that supplier. Each order shows its supplier numbers under the customer name. You can also ask me, for example: customer orders from supplier, then the number.' },
]
export const QUOTE_HELP_GENERAL = 'I can explain the customer reference on an invoice, the remittance line on an invoice, and finding customer orders by supplier. Which one?'
