import type { Rates } from '../insights'
import { DEMO, supabase, type StoreRow } from '../supabase'
import type { ChainWeek, ItemSale, ItemWeek, RankRow, StoreDay, StoreWeek, WeekDates, WeekRef } from './model'
import type { DailyResult, DetailedResult, ReportKind, WeeklyResult } from './parse'
import { demoSalesApi } from './demoSales'
import { supabaseSalesApi } from './supabaseSales'

export interface UploadRecord { id: number; kind: ReportKind; fy: number; week: number; row_count: number; uploaded_by: string; uploaded_at: string }
/** An item found by scanning or typing its code or barcode, with this store's stock. */
export interface ItemInfo { code: string; description: string; vendor_no: string | null; division: string | null; barcode: string | null; inventory: number; moq: number }
/** Item code -> its Business Rank in the week it comes from (null when no week is loaded). */
export interface GroupRanks { week: WeekRef | null; rank: Map<string, number> }
export interface ImportResult { rows: number; unmatched: string[]; note?: string }

/** Everything the Sales tab reads and the admin's upload writes. Row Level Security decides what a store may see; the screens never filter for it. */
export interface SalesApi {
  /** Every week that has been loaded, newest first. */
  weeks(): Promise<WeekDates[]>
  /** One store's week-by-week results, oldest first. */
  history(storeId: string): Promise<StoreWeek[]>
  days(storeId: string, w: WeekRef): Promise<StoreDay[]>
  /** The store's place in each league. Never anyone else's figures. */
  ranks(storeId: string, w: WeekRef): Promise<RankRow[]>
  /** Chain totals and averages, or null when fewer than three stores are in the week. */
  chain(w: WeekRef): Promise<ChainWeek | null>
  items(storeId: string, w: WeekRef): Promise<ItemSale[]>
  /** One item at one store, week by week, for the item popup in the Order tab. */
  itemHistory(storeId: string, itemCode: string): Promise<ItemWeek[]>
  /** Units a week for every item at one store, over the latest weeks of item sales loaded (up to 13). */
  itemRates(storeId: string): Promise<Rates>
  /** The Business Rank of each of these items in the newest Detailed Sales week loaded, stocked here or not. Items not in that week's report are left out. */
  groupRanks(codes: string[]): Promise<GroupRanks>
  /** Finds an item by item number or barcode (leading zeros do not matter), with this store's stock. Null when there is no such item. */
  lookupItem(storeId: string, query: string): Promise<ItemInfo | null>
  /** Admin only: every store's week. */
  league(w: WeekRef): Promise<StoreWeek[]>
  uploads(): Promise<UploadRecord[]>
  importWeekly(r: WeeklyResult, stores: StoreRow[], by: string): Promise<ImportResult>
  importDetailed(r: DetailedResult, stores: StoreRow[], by: string, onProgress: (done: number, total: number) => void): Promise<ImportResult>
  importDaily(r: DailyResult, stores: StoreRow[], by: string): Promise<ImportResult>
  /** What is saved for each week of a year, added up (rows and two totals for each report). Used to check an import against its files. */
  yearTotals(fy: number): Promise<SavedTotals[]>
}

export type SavedSource = 'weekly' | 'items' | 'days'
/** weekly: a = this year's sales, b = last year's; items: a = net sales, b = units; days: a = this year, b = last year. */
export interface SavedTotals { week: number; source: SavedSource; rows: number; a: number; b: number }

const notConnected = (): never => { throw new Error('The back end is not connected yet.') }
const offline: SalesApi = {
  weeks: async () => notConnected(), history: async () => notConnected(), days: async () => notConnected(), ranks: async () => notConnected(), chain: async () => notConnected(),
  items: async () => notConnected(), itemHistory: async () => notConnected(), itemRates: async () => notConnected(), groupRanks: async () => notConnected(), lookupItem: async () => notConnected(), league: async () => notConnected(), uploads: async () => notConnected(), importWeekly: async () => notConnected(),
  importDetailed: async () => notConnected(), importDaily: async () => notConnected(), yearTotals: async () => notConnected(),
}

export const salesApi: SalesApi = DEMO ? demoSalesApi : supabase ? supabaseSalesApi : offline
