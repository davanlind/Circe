import type {
    ShoppingCategory,
    RecipeCategory,
    BudgetCategory,
    MealType,
    TaskFrequency,
    RecipeDifficulty,
    TaskPriority,
    BloodType,
} from './constants';

// Base Entity
export interface BaseEntity {
    id: string;
    created_at: Date;
    updated_at: Date;
}

// User
export interface User extends BaseEntity {
    email: string;
    // Null for accounts created through single sign-on.
    password_hash: string | null;
    name: string;
}

// Family Member
export interface FamilyMember extends BaseEntity {
    user_id: string;
    name: string;
    birth_date?: Date;
    color: string;
    blood_type?: BloodType;
    allergies?: string;
    vaccines?: string;
    emergency_contact?: string;
    medical_notes?: string;
    avatar_url?: string;
}

// Shopping Item
export interface ShoppingItem extends BaseEntity {
    user_id: string;
    name: string;
    category: ShoppingCategory;
    quantity?: number;
    unit?: string;
    price?: number;
    is_checked: boolean;
    notes?: string;
}

// Shopping List Template
export interface ShoppingListTemplate extends BaseEntity {
    user_id: string;
    name: string;
    items: Array<{
        name: string;
        category: ShoppingCategory;
        quantity?: number;
        unit?: string;
    }>;
}

// Task
export interface Task extends BaseEntity {
    user_id: string;
    title: string;
    description?: string;
    is_completed: boolean;
    due_date?: Date;
    frequency?: TaskFrequency;
    priority?: TaskPriority;
    assigned_to?: string[]; // array of family_member_id
    assigned_to_members?: Array<{ id: string; name: string; color: string }>;
    completed_at?: Date;
}

// Appointment
export interface Appointment extends BaseEntity {
    user_id: string;
    title: string;
    description?: string;
    start_time: Date;
    end_time?: Date;
    location?: string;
    family_member_ids?: string[]; // array of family_member_id
    family_members_data?: Array<{ id: string; name: string; color: string }>;
    reminder_30min: boolean;
    reminder_1hour: boolean;
    notes?: string;
}

// Recipe
export interface Recipe extends BaseEntity {
    user_id: string;
    name: string;
    category: RecipeCategory;
    description?: string;
    ingredients: string[];
    instructions: string[];
    prep_time?: number; // minutes
    cook_time?: number; // minutes
    servings?: number;
    difficulty?: RecipeDifficulty;
    tags?: string[];
    image_url?: string;
}

// Meal Plan
export interface MealPlan extends BaseEntity {
    user_id: string;
    date: Date;
    meal_type: MealType;
    recipe_id?: string;
    custom_meal?: string;
    notes?: string;
}

// Budget Entry
export interface BudgetEntry extends BaseEntity {
    user_id: string;
    category: BudgetCategory;
    amount: number;
    description?: string;
    date: Date;
    is_expense: boolean; // true for expense, false for income
}

// Budget Limit
export interface BudgetLimit extends BaseEntity {
    user_id: string;
    category: BudgetCategory;
    monthly_limit: number;
    month: number; // 1-12
    year: number;
}

// Notification
export interface Notification extends BaseEntity {
    user_id: string;
    title: string;
    message: string;
    type: 'appointment' | 'task' | 'budget' | 'general';
    is_read: boolean;
    related_id?: string; // ID of related entity
}

// API Response Types
export interface ApiResponse<T> {
    success: boolean;
    data?: T;
    error?: string;
    message?: string;
}

export interface PaginatedResponse<T> {
    items: T[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}

// Statistics Types
export interface TaskStatistics {
    total: number;
    completed: number;
    pending: number;
    completionRate: number;
    byPriority: Record<TaskPriority, number>;
    byFrequency: Record<TaskFrequency, number>;
}

export interface BudgetStatistics {
    totalExpenses: number;
    totalIncome: number;
    balance: number;
    byCategory: Record<BudgetCategory, number>;
    monthlyTrend: Array<{
        month: string;
        expenses: number;
        income: number;
    }>;
}

export interface DashboardStats {
    upcomingAppointments: number;
    pendingTasks: number;
    shoppingItems: number;
    thisMonthExpenses: number;
    budgetAlerts: number;
}

// ─── Circe: AI receipt OCR and Smart Restock ─────────────────────────────────
// The wire contract of /api/pantry/receipts/* and /api/pantry/restock-*.
// Imported as types only (erased at build time) by the server and the client.

/** Where a product is kept at home (the pantry also knows 'other'). */
export type ReceiptStorageLocation = 'fridge' | 'freezer' | 'cupboard';

export type ReceiptStoreChain = 'woolworths' | 'coles' | 'aldi' | 'iga' | 'costco' | 'other';

/** What kind of product a receipt line is, which drives its default shelf life. */
export type ReceiptItemCategory =
    | 'produce'
    | 'meat_seafood'
    | 'dairy_eggs'
    | 'bakery'
    | 'deli'
    | 'frozen'
    | 'pantry_staple'
    | 'snacks'
    | 'drinks'
    | 'household'
    | 'personal_care'
    | 'baby'
    | 'pet'
    | 'other';

/** One product line of a receipt, as Gemini read it and the server checked it. */
export interface ReceiptLine {
    /** Unique within one scan ('l1', 'l2'...). */
    id: string;
    /** The line as printed, e.g. "WW FC MILK 2L". */
    rawText: string;
    /** Clean human-readable name, e.g. "Woolworths Full Cream Milk 2 L". */
    name: string;
    /** Short generic product, e.g. "milk": used to match and to learn cadence. */
    genericName: string;
    /** How many were bought (a weight in kg for weighed produce). */
    quantity: number;
    /** 'kg' for weighed items, null when counted. */
    unit: string | null;
    /** What the line cost, in AUD, after any line discount. */
    linePrice: number | null;
    category: ReceiptItemCategory;
    /** True for food and groceries kept at home; false for non-food household items. */
    isPantryItem: boolean;
    location: ReceiptStorageLocation;
    /** Estimated use-by day (YYYY-MM-DD), from the purchase date and the category. */
    useByDate: string | null;
}

/** An unchecked shopping-list item that a receipt line seems to have bought. */
export interface ReceiptShoppingMatch {
    shoppingItemId: string;
    shoppingItemName: string;
    lineId: string;
    lineName: string;
    /** 0..1, how close the names are. */
    score: number;
}

export interface ReceiptScanResult {
    store: { name: string | null; chain: ReceiptStoreChain };
    /** YYYY-MM-DD; today when the receipt shows no readable date. */
    purchaseDate: string;
    purchaseDateRead: boolean;
    /** The receipt total in AUD, as printed. */
    total: number | null;
    currency: 'AUD';
    lines: ReceiptLine[];
    shoppingMatches: ReceiptShoppingMatch[];
    /** The family's budget category groceries most likely belong to. */
    suggestedBudgetCategory: string;
    /** The Gemini model that read the receipt. */
    model: string;
}

/** A product the family confirmed, to go into the pantry. */
export interface ReceiptApplyItem {
    name: string;
    genericName?: string | null;
    quantity: number | null;
    unit?: string | null;
    location: ReceiptStorageLocation | 'other';
    useByDate?: string | null;
    linePrice?: number | null;
    category?: ReceiptItemCategory | null;
}

/** A line that was bought but does not go into the pantry (still learnt by Smart Restock). */
export interface ReceiptOtherPurchase {
    name: string;
    genericName?: string | null;
    quantity?: number | null;
    linePrice?: number | null;
    category?: ReceiptItemCategory | null;
}

export interface ReceiptApplyRequest {
    store?: string | null;
    purchaseDate: string;
    total?: number | null;
    pantryItems: ReceiptApplyItem[];
    otherPurchases?: ReceiptOtherPurchase[];
    /** Unchecked shopping-list items to tick off as bought. */
    checkShoppingItemIds: string[];
    /** One budget expense for the receipt; null or enabled:false for none (parents only). */
    budget?: { enabled: boolean; category: string; amount?: number | null; description?: string | null } | null;
}

export interface ReceiptApplyResult {
    pantryAdded: number;
    pantryRestocked: number;
    shoppingChecked: number;
    budgetEntryId: string | null;
    historyRecorded: number;
}

/** A product the family usually buys again about now (deterministic, no AI). */
export interface RestockSuggestion {
    /** The normalised product name: the key of every restock action. */
    key: string;
    /** The name it was last bought under. */
    name: string;
    location: ReceiptStorageLocation | 'other' | null;
    purchaseCount: number;
    avgIntervalDays: number;
    lastPurchasedOn: string;
    daysSinceLast: number;
    nextDueOn: string;
    /** Days until it is due: 0 today, negative once overdue. */
    dueInDays: number;
    lastStore: string | null;
    lastUnitPrice: number | null;
}

export interface RestockOverview {
    /** Due within windowDays or overdue, most urgent first. */
    suggestions: RestockSuggestion[];
    /** Products bought at least once. */
    trackedItems: number;
    /** Products with a learned cadence (two purchases or more). */
    learnedItems: number;
    windowDays: number;
}
