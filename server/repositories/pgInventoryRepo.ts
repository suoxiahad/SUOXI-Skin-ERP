/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Repository: Inventory, Non-Destructive Stock Adjustments,
 * Suppliers, Purchase Orders & Goods Received Notes (GRN)
 */

import crypto from 'node:crypto';
import type {
  GoodsReceivedNote,
  GRNItem,
  InventoryItem,
  PaymentMethod,
  ProductBatch,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseReturn,
  StockAdjustment,
  Supplier,
  SupplierPayment,
  User,
} from '../../src/types/index.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import {
  pgLogAuditEvent,
  pgRequireBranch,
  toDateOnly,
  toIsoString,
  toNumber,
} from './pgHelpers.ts';

function computeInventoryStatus(
  currentStock: number,
  reorderLevel: number,
  expiryDate?: string
): InventoryItem['status'] {
  if (expiryDate) {
    const today = new Date().toISOString().slice(0, 10);
    if (expiryDate < today) {
      return 'expired';
    }
  }
  return currentStock <= reorderLevel ? 'low_stock' : 'in_stock';
}

function mapInventoryRow(row: Record<string, unknown>): InventoryItem {
  const currentStock = toNumber(row.current_stock);
  const reorderLevel = toNumber(row.reorder_level, 5);
  const expiryDate = toDateOnly(row.expiry_date);
  return {
    id: String(row.id),
    itemCode: String(row.item_code),
    name: String(row.name),
    category: row.category as InventoryItem['category'],
    brand: String(row.brand || ''),
    productType: (row.product_type as InventoryItem['productType']) || 'dual_use',
    barcode: row.barcode ? String(row.barcode) : undefined,
    sku: row.sku ? String(row.sku) : undefined,
    description: row.description ? String(row.description) : undefined,
    currentStock,
    unit: (row.unit as InventoryItem['unit']) || 'pieces',
    reorderLevel,
    unitCostBDT: toNumber(row.unit_cost_bdt),
    sellingPriceBDT: toNumber(row.selling_price_bdt),
    batchNumber: String(row.batch_number || ''),
    expiryDate,
    batches: Array.isArray(row.batches) ? (row.batches as ProductBatch[]) : [],
    usageProtocol: row.usage_protocol ? String(row.usage_protocol) : undefined,
    branchId: String(row.branch_id),
    branchName: String(row.branch_name || ''),
    status: (row.status as InventoryItem['status']) || computeInventoryStatus(currentStock, reorderLevel, expiryDate),
    isActive: row.is_active !== false,
  };
}

function mapStockAdjustmentRow(row: Record<string, unknown>): StockAdjustment {
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    itemName: String(row.item_name),
    branchId: row.branch_id ? String(row.branch_id) : undefined,
    batchNumber: String(row.batch_number || ''),
    adjustmentType: row.adjustment_type as StockAdjustment['adjustmentType'],
    quantityDelta: toNumber(row.quantity_delta),
    balanceAfter: toNumber(row.balance_after),
    unitCostBDT: row.unit_cost_bdt !== null && row.unit_cost_bdt !== undefined ? toNumber(row.unit_cost_bdt) : undefined,
    reason: String(row.reason),
    adjustedBy: String(row.adjusted_by),
    adjustedAt: toIsoString(row.adjusted_at),
  };
}

function mapSupplierRow(row: Record<string, unknown>): Supplier {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    contactPerson: String(row.contact_person || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    address: String(row.address || ''),
    brandsSupplied: Array.isArray(row.brands_supplied) ? (row.brands_supplied as string[]) : [],
    paymentTerms: (row.payment_terms as Supplier['paymentTerms']) || 'Net 30',
    balanceDueBDT: toNumber(row.balance_due_bdt),
    isActive: row.is_active !== false,
    createdAt: row.created_at ? toIsoString(row.created_at) : undefined,
  };
}

function mapPurchaseOrderRow(row: Record<string, unknown>): PurchaseOrder {
  return {
    id: String(row.id),
    poNumber: String(row.po_number),
    invoiceNo: row.invoice_no ? String(row.invoice_no) : undefined,
    supplierId: String(row.supplier_id),
    supplierName: String(row.supplier_name),
    orderDate: toDateOnly(row.order_date),
    expectedDeliveryDate: toDateOnly(row.expected_delivery_date),
    items: Array.isArray(row.items) ? (row.items as PurchaseOrderItem[]) : [],
    subtotalBDT: toNumber(row.subtotal_bdt),
    discountBDT: toNumber(row.discount_bdt),
    taxBDT: toNumber(row.tax_bdt),
    totalBDT: toNumber(row.total_bdt),
    paidBDT: toNumber(row.paid_bdt),
    dueBDT: toNumber(row.due_bdt),
    status: row.status as PurchaseOrder['status'],
    paymentStatus: row.payment_status as PurchaseOrder['paymentStatus'],
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: toIsoString(row.created_at),
    createdBy: String(row.created_by || ''),
  };
}

function mapGrnRow(row: Record<string, unknown>): GoodsReceivedNote {
  return {
    id: String(row.id),
    grnNumber: String(row.grn_number),
    poId: row.po_id ? String(row.po_id) : undefined,
    poNumber: row.po_number ? String(row.po_number) : undefined,
    supplierId: String(row.supplier_id),
    supplierName: String(row.supplier_name),
    receivedDate: toDateOnly(row.received_date),
    receivedBy: String(row.received_by),
    invoiceRefNumber: row.invoice_ref_number ? String(row.invoice_ref_number) : undefined,
    items: Array.isArray(row.items) ? (row.items as GRNItem[]) : [],
    totalCostBDT: toNumber(row.total_cost_bdt),
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: toIsoString(row.created_at),
  };
}

export const pgInventoryRepo = {
  // ---------------------------------------------------------------------------
  // Inventory Products
  // ---------------------------------------------------------------------------
  async listInventory(filters: {
    branchId?: string;
    category?: string;
    productType?: string;
    status?: string;
    search?: string;
  }): Promise<InventoryItem[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters.branchId && filters.branchId !== 'all') {
      params.push(filters.branchId);
      clauses.push(`branch_id = $${params.length}`);
    }
    if (filters.category && filters.category !== 'all') {
      params.push(filters.category);
      clauses.push(`category = $${params.length}`);
    }
    if (filters.productType && filters.productType !== 'all') {
      params.push(filters.productType);
      clauses.push(`product_type = $${params.length}`);
    }
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      clauses.push(`status = $${params.length}`);
    }
    if (filters.search && filters.search.trim()) {
      params.push(`%${filters.search.trim()}%`);
      const idx = params.length;
      clauses.push(
        `(name ILIKE $${idx} OR item_code ILIKE $${idx} OR brand ILIKE $${idx} OR COALESCE(barcode, '') ILIKE $${idx} OR COALESCE(sku, '') ILIKE $${idx})`
      );
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await pgQuery(
      `SELECT * FROM inventory_items ${whereSql} ORDER BY created_at DESC`,
      params
    );
    return res.rows.map((r) => mapInventoryRow(r as Record<string, unknown>));
  },

  async createInventoryItem(
    input: {
      name: string;
      category: InventoryItem['category'];
      brand: string;
      productType: NonNullable<InventoryItem['productType']>;
      currentStock: number;
      unit: InventoryItem['unit'];
      reorderLevel: number;
      unitCostBDT: number;
      sellingPriceBDT: number;
      batchNumber: string;
      expiryDate: string;
      barcode?: string;
      sku?: string;
      description?: string;
      usageProtocol?: string;
      branchId?: string;
      branchName?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<InventoryItem> {
    return withPgTransaction(async (client) => {
      const branch = await pgRequireBranch(input.branchId || actor.branchId, client);
      const branchId = branch.id;
      const branchName = branch.name;

      const countRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM inventory_items');
      const seq = String(Number(countRes.rows[0]?.cnt || 0) + 1).padStart(3, '0');
      const catPrefix = input.category.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'GEN';
      const itemCode = `SKU-${catPrefix}-${seq}-${crypto.randomInt(10, 99)}`;
      const id = `inv-item-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const barcode = input.barcode || `890123${crypto.randomInt(1000, 9999)}`;
      const sku = input.sku || `${input.brand.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'PRD'}-${seq}`;
      const status = computeInventoryStatus(input.currentStock, input.reorderLevel, input.expiryDate);

      const initialBatches: ProductBatch[] = [
        {
          batchNumber: input.batchNumber,
          expiryDate: input.expiryDate,
          quantity: input.currentStock,
          costPriceBDT: input.unitCostBDT,
          receivedDate: new Date().toISOString().slice(0, 10),
        },
      ];

      const ins = await client.query(
        `
        INSERT INTO inventory_items (
          id, item_code, name, category, brand, product_type, barcode, sku, description,
          current_stock, unit, reorder_level, unit_cost_bdt, selling_price_bdt,
          batch_number, expiry_date, batches, usage_protocol, branch_id, branch_name, status, is_active
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14,
          $15, $16::date, $17::jsonb, $18, $19, $20, $21, TRUE
        )
        RETURNING *
        `,
        [
          id,
          itemCode,
          input.name.trim(),
          input.category.trim(),
          input.brand.trim(),
          input.productType.trim(),
          barcode,
          sku,
          input.description || null,
          input.currentStock,
          input.unit.trim(),
          input.reorderLevel,
          input.unitCostBDT,
          input.sellingPriceBDT,
          input.batchNumber,
          input.expiryDate || null,
          JSON.stringify(initialBatches),
          input.usageProtocol || null,
          branchId,
          branchName,
          status,
        ]
      );

      const created = mapInventoryRow(ins.rows[0] as Record<string, unknown>);

      if (input.batchNumber) {
        const batchId = `bat-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        await client.query(
          `
          INSERT INTO product_batches (
            id, inventory_item_id, branch_id, batch_number, expiry_date,
            unit_cost_bdt, quantity_received, quantity_on_hand
          )
          VALUES ($1, $2, $3, $4, $5::date, $6, $7, $7)
          ON CONFLICT (branch_id, inventory_item_id, batch_number) DO UPDATE
          SET quantity_on_hand = EXCLUDED.quantity_on_hand, updated_at = NOW()
          `,
          [batchId, created.id, branchId, input.batchNumber, input.expiryDate || null, input.unitCostBDT, input.currentStock]
        );
      }

      if (input.currentStock > 0) {
        await client.query(
          `
          INSERT INTO stock_movements (
            id, branch_id, inventory_item_id, batch_number, movement_type,
            quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
          )
          VALUES ($1, $2, $3, $4, 'initial_stock', $5, $5, $6, 'inventory_item', $3, 'Initial product creation', $7)
          `,
          [
            `smv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            branchId,
            created.id,
            input.batchNumber || null,
            input.currentStock,
            input.unitCostBDT,
            actor.id,
          ]
        );
      }

      await pgLogAuditEvent(
        actor,
        'INVENTORY_ITEM_CREATED',
        'inventory',
        created.id,
        `Added product ${created.name} (${created.itemCode}) [${created.productType}] with initial stock of ${created.currentStock} ${created.unit}`,
        ipAddress,
        client
      );

      return created;
    });
  },

  async updateInventoryItem(
    id: string,
    patch: Partial<{
      name: string;
      category: InventoryItem['category'];
      brand: string;
      productType: InventoryItem['productType'];
      unit: InventoryItem['unit'];
      sellingPriceBDT: number;
      unitCostBDT: number;
      reorderLevel: number;
      usageProtocol: string;
      description: string;
      barcode: string;
      sku: string;
      isActive: boolean;
    }>,
    actor: User,
    ipAddress: string
  ): Promise<InventoryItem | null> {
    return withPgTransaction(async (client) => {
      const existingRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [id]);
      if (existingRes.rowCount === 0) return null;

      const current = mapInventoryRow(existingRes.rows[0] as Record<string, unknown>);
      const nextReorder = patch.reorderLevel ?? current.reorderLevel;
      const nextStatus = computeInventoryStatus(current.currentStock, nextReorder, current.expiryDate);

      const upd = await client.query(
        `
        UPDATE inventory_items
        SET
          name = $2,
          category = $3,
          brand = $4,
          product_type = $5,
          unit = $6,
          selling_price_bdt = $7,
          unit_cost_bdt = $8,
          reorder_level = $9,
          usage_protocol = $10,
          description = $11,
          barcode = $12,
          sku = $13,
          is_active = $14,
          status = $15,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
          id,
          patch.name !== undefined ? patch.name.trim() : current.name,
          patch.category !== undefined ? patch.category.trim() : current.category,
          patch.brand !== undefined ? patch.brand.trim() : current.brand,
          patch.productType !== undefined ? patch.productType.trim() : current.productType ?? 'dual_use',
          patch.unit !== undefined ? patch.unit.trim() : current.unit,
          patch.sellingPriceBDT ?? current.sellingPriceBDT,
          patch.unitCostBDT ?? current.unitCostBDT,
          nextReorder,
          patch.usageProtocol !== undefined ? patch.usageProtocol : current.usageProtocol || null,
          patch.description !== undefined ? patch.description : current.description || null,
          patch.barcode !== undefined ? patch.barcode : current.barcode || null,
          patch.sku !== undefined ? patch.sku : current.sku || null,
          patch.isActive !== undefined ? patch.isActive : current.isActive !== false,
          nextStatus,
        ]
      );

      const updated = mapInventoryRow(upd.rows[0] as Record<string, unknown>);
      await pgLogAuditEvent(
        actor,
        'INVENTORY_ITEM_UPDATED',
        'inventory',
        updated.id,
        `Updated product ${updated.name} (${updated.itemCode})`,
        ipAddress,
        client
      );
      return updated;
    });
  },

  // ---------------------------------------------------------------------------
  // Non-Destructive Stock Adjustments (ACID Row-Locked)
  // ---------------------------------------------------------------------------
  async listAdjustments(limit = 200, branchId?: string): Promise<StockAdjustment[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 1000);
    if (branchId && branchId !== 'all') {
      const res = await pgQuery(
        `
        SELECT sa.*, COALESCE(sa.branch_id, ii.branch_id) AS branch_id
        FROM stock_adjustments sa
        LEFT JOIN inventory_items ii ON ii.id = sa.item_id
        WHERE COALESCE(sa.branch_id, ii.branch_id) = $1
        ORDER BY sa.adjusted_at DESC
        LIMIT $2
        `,
        [branchId, safeLimit]
      );
      return res.rows.map((r) => mapStockAdjustmentRow(r as Record<string, unknown>));
    }
    const res = await pgQuery(
      `
      SELECT sa.*, COALESCE(sa.branch_id, ii.branch_id) AS branch_id
      FROM stock_adjustments sa
      LEFT JOIN inventory_items ii ON ii.id = sa.item_id
      ORDER BY sa.adjusted_at DESC
      LIMIT $1
      `,
      [safeLimit]
    );
    return res.rows.map((r) => mapStockAdjustmentRow(r as Record<string, unknown>));
  },

  async adjustStock(
    input: {
      itemId: string;
      adjustmentType: StockAdjustment['adjustmentType'];
      quantityDelta: number;
      reason: string;
      batchNumber?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<{ item: InventoryItem; adjustment: StockAdjustment }> {
    return withPgTransaction(async (client) => {
      const itemRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [input.itemId]);
      if (itemRes.rowCount === 0) {
        const err = new Error('Inventory item not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }

      const item = mapInventoryRow(itemRes.rows[0] as Record<string, unknown>);
      const newStock = item.currentStock + input.quantityDelta;

      if (newStock < 0) {
        const err = new Error(
          `Cannot deduct ${Math.abs(input.quantityDelta)} units. Current stock is only ${item.currentStock}.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'INSUFFICIENT_STOCK';
        throw err;
      }

      const nextStatus = computeInventoryStatus(newStock, item.reorderLevel, item.expiryDate);
      const updRes = await client.query(
        `
        UPDATE inventory_items
        SET current_stock = $2, status = $3, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [item.id, newStock, nextStatus]
      );

      const updatedItem = mapInventoryRow(updRes.rows[0] as Record<string, unknown>);
      const batchNumber = input.batchNumber || item.batchNumber || '';
      const adjId = `stk-adj-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

      const adjRes = await client.query(
        `
        INSERT INTO stock_adjustments (
          id, item_id, item_name, branch_id, batch_number, adjustment_type,
          quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
        RETURNING *
        `,
        [
          adjId,
          item.id,
          item.name,
          item.branchId,
          batchNumber,
          input.adjustmentType,
          input.quantityDelta,
          newStock,
          item.unitCostBDT,
          input.reason,
          actor.name,
        ]
      );

      const adjustment = mapStockAdjustmentRow(adjRes.rows[0] as Record<string, unknown>);

      await client.query(
        `
        INSERT INTO stock_movements (
          id, branch_id, inventory_item_id, batch_number, movement_type,
          quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'stock_adjustment', $9, $10, $11)
        `,
        [
          `smv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          item.branchId,
          item.id,
          batchNumber || null,
          input.adjustmentType,
          input.quantityDelta,
          newStock,
          item.unitCostBDT,
          adjId,
          input.reason,
          actor.id,
        ]
      );

      await pgLogAuditEvent(
        actor,
        'STOCK_ADJUSTMENT',
        'inventory',
        item.id,
        `Adjusted stock for ${item.name} (${batchNumber}) by ${input.quantityDelta > 0 ? '+' : ''}${input.quantityDelta} units. New balance: ${newStock}. Reason: ${input.reason}`,
        ipAddress,
        client
      );

      return { item: updatedItem, adjustment };
    });
  },

  // ---------------------------------------------------------------------------
  // Suppliers
  // ---------------------------------------------------------------------------
  async listSuppliers(): Promise<Supplier[]> {
    const res = await pgQuery('SELECT * FROM suppliers ORDER BY created_at DESC');
    return res.rows.map((r) => mapSupplierRow(r as Record<string, unknown>));
  },

  async createSupplier(
    input: {
      name: string;
      contactPerson: string;
      phone: string;
      email: string;
      address: string;
      brandsSupplied: string[];
      paymentTerms: Supplier['paymentTerms'];
      balanceDueBDT: number;
    },
    actor: User,
    ipAddress: string
  ): Promise<Supplier> {
    return withPgTransaction(async (client) => {
      const id = `sup-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const prefix = input.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'SUP';
      const code = `SUP-${prefix}-${crypto.randomInt(100, 999)}`;

      const ins = await client.query(
        `
        INSERT INTO suppliers (
          id, code, name, contact_person, phone, email, address,
          brands_supplied, payment_terms, balance_due_bdt, is_active
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, TRUE)
        RETURNING *
        `,
        [
          id,
          code,
          input.name,
          input.contactPerson,
          input.phone,
          input.email,
          input.address,
          JSON.stringify(input.brandsSupplied || []),
          input.paymentTerms,
          input.balanceDueBDT,
        ]
      );

      const created = mapSupplierRow(ins.rows[0] as Record<string, unknown>);

      await pgLogAuditEvent(
        actor,
        'SUPPLIER_CREATED',
        'inventory',
        created.id,
        `Registered supplier ${created.name} (${created.code})`,
        ipAddress,
        client
      );

      return created;
    });
  },

  async updateSupplier(
    id: string,
    patch: Partial<{
      name: string;
      contactPerson: string;
      phone: string;
      email: string;
      address: string;
      brandsSupplied: string[];
      paymentTerms: Supplier['paymentTerms'];
      isActive: boolean;
    }>,
    actor: User,
    ipAddress: string
  ): Promise<Supplier | null> {
    return withPgTransaction(async (client) => {
      const curRes = await client.query('SELECT * FROM suppliers WHERE id = $1 FOR UPDATE', [id]);
      if (curRes.rowCount === 0) return null;
      const cur = mapSupplierRow(curRes.rows[0] as Record<string, unknown>);

      const upd = await client.query(
        `
        UPDATE suppliers
        SET name = $2,
            contact_person = $3,
            phone = $4,
            email = $5,
            address = $6,
            brands_supplied = $7::jsonb,
            payment_terms = $8,
            is_active = $9
        WHERE id = $1
        RETURNING *
        `,
        [
          id,
          patch.name ?? cur.name,
          patch.contactPerson ?? cur.contactPerson,
          patch.phone ?? cur.phone,
          patch.email ?? cur.email,
          patch.address ?? cur.address,
          JSON.stringify(patch.brandsSupplied ?? cur.brandsSupplied),
          patch.paymentTerms ?? cur.paymentTerms,
          patch.isActive !== undefined ? patch.isActive : cur.isActive,
        ]
      );
      const updated = mapSupplierRow(upd.rows[0] as Record<string, unknown>);
      await pgLogAuditEvent(
        actor,
        'SUPPLIER_UPDATED',
        'inventory',
        updated.id,
        `Updated supplier ${updated.name} (${updated.code})`,
        ipAddress,
        client
      );
      return updated;
    });
  },

  async deleteSupplier(
    id: string,
    actor: User,
    ipAddress: string
  ): Promise<{ deleted: boolean; id: string } | null> {
    return withPgTransaction(async (client) => {
      const curRes = await client.query('SELECT * FROM suppliers WHERE id = $1 FOR UPDATE', [id]);
      if (curRes.rowCount === 0) return null;
      const cur = mapSupplierRow(curRes.rows[0] as Record<string, unknown>);

      const [poRes, payRes, retRes] = await Promise.all([
        client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM purchase_orders WHERE supplier_id = $1', [id]),
        client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM supplier_payments WHERE supplier_id = $1', [id]),
        client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM purchase_returns WHERE supplier_id = $1', [id]),
      ]);

      const poCount = Number(poRes.rows[0]?.cnt || 0);
      const payCount = Number(payRes.rows[0]?.cnt || 0);
      const retCount = Number(retRes.rows[0]?.cnt || 0);

      if (poCount > 0 || payCount > 0 || retCount > 0 || cur.balanceDueBDT > 0) {
        const err = new Error(
          `Cannot permanently delete "${cur.name}" because linked purchase orders (${poCount}), payments (${payCount}), or balance due exist. Deactivate/Archive it instead.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'CONFLICT';
        throw err;
      }

      try {
        await client.query('DELETE FROM suppliers WHERE id = $1', [id]);
      } catch (dbErr: unknown) {
        const pgCode = (dbErr as { code?: string })?.code;
        if (pgCode === '23503') {
          const err = new Error(
            `Cannot permanently delete "${cur.name}" because historical inventory records reference it. Deactivate/Archive it instead.`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 409;
          err.code = 'CONFLICT';
          throw err;
        }
        throw dbErr;
      }

      await pgLogAuditEvent(
        actor,
        'SUPPLIER_DELETED',
        'inventory',
        cur.id,
        `Permanently deleted supplier ${cur.name} (${cur.code})`,
        ipAddress,
        client
      );
      return { deleted: true, id: cur.id };
    });
  },

  async listSupplierPayments(supplierId?: string): Promise<SupplierPayment[]> {
    const res = supplierId
      ? await pgQuery('SELECT * FROM supplier_payments WHERE supplier_id = $1 ORDER BY paid_date DESC, created_at DESC', [supplierId])
      : await pgQuery('SELECT * FROM supplier_payments ORDER BY paid_date DESC, created_at DESC LIMIT 300');
    return res.rows.map((r) => ({
      id: String(r.id),
      paymentNumber: String(r.payment_number),
      supplierId: String(r.supplier_id),
      purchaseOrderId: r.purchase_order_id ? String(r.purchase_order_id) : undefined,
      branchId: r.branch_id ? String(r.branch_id) : undefined,
      amountBDT: toNumber(r.amount_bdt),
      method: (r.method as PaymentMethod) || 'bank_transfer',
      transactionRef: r.transaction_ref ? String(r.transaction_ref) : undefined,
      paidDate: toDateOnly(r.paid_date),
      notes: r.notes ? String(r.notes) : undefined,
      paidById: r.paid_by_id ? String(r.paid_by_id) : undefined,
      paidByName: String(r.paid_by_name || ''),
      createdAt: toIsoString(r.created_at),
    }));
  },

  async recordSupplierPayment(
    supplierId: string,
    input: {
      amountBDT: number;
      method: PaymentMethod;
      transactionRef?: string;
      paidDate?: string;
      notes?: string;
      branchId?: string;
      recordExpense?: boolean;
      purchaseOrderId?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<{ supplier: Supplier; payment: SupplierPayment; po?: PurchaseOrder }> {
    return withPgTransaction(async (client) => {
      const supRes = await client.query('SELECT * FROM suppliers WHERE id = $1 FOR UPDATE', [supplierId]);
      if (supRes.rowCount === 0) {
        const err = new Error('Supplier not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const supRow = supRes.rows[0];
      const currentBalance = toNumber(supRow.balance_due_bdt, 0);
      const amount = Number(Number(input.amountBDT).toFixed(2));
      if (!Number.isFinite(amount) || amount <= 0) {
        const err = new Error('Payment amount must be greater than zero') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      let updatedPo: PurchaseOrder | undefined;
      if (input.purchaseOrderId) {
        const poRes = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [input.purchaseOrderId]);
        if (poRes.rowCount === 0) {
          const err = new Error('Purchase order not found') as Error & { statusCode?: number; code?: string };
          err.statusCode = 404;
          err.code = 'NOT_FOUND';
          throw err;
        }
        const poCur = mapPurchaseOrderRow(poRes.rows[0] as Record<string, unknown>);
        const prevPaid = poCur.paidBDT || 0;
        const poTotal = poCur.totalBDT || 0;
        const poRemaining = Math.max(0, poTotal - prevPaid);
        if (amount > poRemaining + 0.01) {
          const err = new Error(
            `Payment ৳ ${amount} exceeds PO remaining due ৳ ${poRemaining.toFixed(2)}`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'EXCEEDS_PO_DUE';
          throw err;
        }
        const nextPaid = Number((prevPaid + amount).toFixed(2));
        const nextDue = Math.max(0, Number((poTotal - nextPaid).toFixed(2)));
        const nextPayStatus: PurchaseOrder['paymentStatus'] =
          nextDue <= 0.01 ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';
        const poUpd = await client.query(
          `
          UPDATE purchase_orders
          SET paid_bdt = $2, due_bdt = $3, payment_status = $4
          WHERE id = $1
          RETURNING *
          `,
          [poCur.id, nextPaid, nextDue, nextPayStatus]
        );
        updatedPo = mapPurchaseOrderRow(poUpd.rows[0] as Record<string, unknown>);
      }

      const nextSupDue = Math.max(0, Number((currentBalance - amount).toFixed(2)));
      const supUpd = await client.query(
        'UPDATE suppliers SET balance_due_bdt = $2 WHERE id = $1 RETURNING *',
        [supplierId, nextSupDue]
      );
      const supplier = mapSupplierRow(supUpd.rows[0] as Record<string, unknown>);

      const branch = await pgRequireBranch(input.branchId || actor.branchId, client);
      const paidDate = input.paidDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      const payId = `spay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const payNum = `SPAY-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;

      const insPay = await client.query(
        `
        INSERT INTO supplier_payments (
          id, payment_number, supplier_id, purchase_order_id, branch_id,
          amount_bdt, method, transaction_ref, paid_date, notes, paid_by_id, paid_by_name
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11, $12)
        RETURNING *
        `,
        [
          payId,
          payNum,
          supplierId,
          input.purchaseOrderId || null,
          branch.id,
          amount,
          input.method,
          input.transactionRef?.trim() || null,
          paidDate,
          input.notes?.trim() || null,
          actor.id,
          actor.name,
        ]
      );

      if (input.recordExpense !== false) {
        const expId = `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        const expTitle = updatedPo
          ? `Supplier Payment: ${supplier.name} (${updatedPo.poNumber})`
          : `Supplier Payment: ${supplier.name}`;
        await client.query(
          `
          INSERT INTO clinic_expenses (
            id, branch_id, branch_name, category, title, amount_bdt,
            payment_method, expense_date, reference_no, notes, recorded_by_id, recorded_by_name
          )
          VALUES ($1, $2, $3, 'Clinical Supplies & Consumables', $4, $5, $6, $7::date, $8, $9, $10, $11)
          `,
          [
            expId,
            branch.id,
            branch.name,
            expTitle,
            amount,
            input.method,
            paidDate,
            input.transactionRef?.trim() || payNum,
            input.notes?.trim() || `Supplier settlement (${payNum})`,
            actor.id,
            actor.name,
          ]
        );
      }

      await pgLogAuditEvent(
        actor,
        'SUPPLIER_PAYMENT_RECORDED',
        'inventory',
        supplier.id,
        `Paid ৳ ${amount.toLocaleString()} to ${supplier.name} via ${input.method} (${payNum})${updatedPo ? ` for PO ${updatedPo.poNumber}` : ''}`,
        ipAddress,
        client
      );

      const pr = insPay.rows[0];
      const payment: SupplierPayment = {
        id: String(pr.id),
        paymentNumber: String(pr.payment_number),
        supplierId: String(pr.supplier_id),
        purchaseOrderId: pr.purchase_order_id ? String(pr.purchase_order_id) : undefined,
        branchId: pr.branch_id ? String(pr.branch_id) : undefined,
        amountBDT: toNumber(pr.amount_bdt),
        method: (pr.method as PaymentMethod) || 'bank_transfer',
        transactionRef: pr.transaction_ref ? String(pr.transaction_ref) : undefined,
        paidDate: toDateOnly(pr.paid_date),
        notes: pr.notes ? String(pr.notes) : undefined,
        paidById: pr.paid_by_id ? String(pr.paid_by_id) : undefined,
        paidByName: String(pr.paid_by_name || actor.name),
        createdAt: toIsoString(pr.created_at),
      };

      return { supplier, payment, po: updatedPo };
    });
  },

  // ---------------------------------------------------------------------------
  // Purchase Orders & Goods Received Notes (GRN)
  // ---------------------------------------------------------------------------
  async listPurchaseOrders(): Promise<PurchaseOrder[]> {
    const res = await pgQuery('SELECT * FROM purchase_orders ORDER BY created_at DESC');
    return res.rows.map((r) => mapPurchaseOrderRow(r as Record<string, unknown>));
  },

  async listGoodsReceivedNotes(): Promise<GoodsReceivedNote[]> {
    const res = await pgQuery('SELECT * FROM goods_received_notes ORDER BY created_at DESC');
    return res.rows.map((r) => mapGrnRow(r as Record<string, unknown>));
  },

  async createPurchaseOrder(
    input: {
      supplierId: string;
      expectedDeliveryDate: string;
      invoiceNo?: string;
      items: Array<{ itemId: string; orderedQty: number; unitCostBDT: number }>;
      notes?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<PurchaseOrder> {
    return withPgTransaction(async (client) => {
      const supRes = await client.query('SELECT * FROM suppliers WHERE id = $1', [input.supplierId]);
      if (supRes.rowCount === 0) {
        const err = new Error('Supplier not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const supplier = mapSupplierRow(supRes.rows[0] as Record<string, unknown>);

      const itemIds = input.items.map((i) => i.itemId);
      const invRes = await client.query<{ id: string; item_code: string; name: string }>(
        'SELECT id, item_code, name FROM inventory_items WHERE id = ANY($1::text[])',
        [itemIds]
      );
      const invMap = new Map(invRes.rows.map((r) => [r.id, r]));

      let subtotal = 0;
      const poItems: PurchaseOrderItem[] = input.items.map((it) => {
        const found = invMap.get(it.itemId);
        const total = Number((it.orderedQty * it.unitCostBDT).toFixed(2));
        subtotal += total;
        return {
          itemId: it.itemId,
          itemCode: found?.item_code || 'SKU-GEN',
          itemName: found?.name || 'Unknown Product',
          orderedQty: it.orderedQty,
          receivedQty: 0,
          unitCostBDT: it.unitCostBDT,
          totalBDT: total,
        };
      });

      const cntRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM purchase_orders');
      const year = new Date().getFullYear();
      const seq = String(Number(cntRes.rows[0]?.cnt || 0) + 1).padStart(4, '0');
      const poNumber = `PO-${year}-${seq}-${crypto.randomInt(10, 99)}`;
      const id = `po-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const orderDate = new Date().toISOString().slice(0, 10);

      const ins = await client.query(
        `
        INSERT INTO purchase_orders (
          id, po_number, invoice_no, supplier_id, supplier_name, order_date, expected_delivery_date,
          items, subtotal_bdt, discount_bdt, tax_bdt, total_bdt, paid_bdt, due_bdt,
          status, payment_status, notes, created_by
        )
        VALUES (
          $1, $2, $3, $4, $5, $6::date, $7::date,
          $8::jsonb, $9, 0, 0, $9, 0, $9,
          'ordered', 'unpaid', $10, $11
        )
        RETURNING *
        `,
        [
          id,
          poNumber,
          input.invoiceNo?.trim() || null,
          supplier.id,
          supplier.name,
          orderDate,
          input.expectedDeliveryDate || null,
          JSON.stringify(poItems),
          subtotal,
          input.notes || null,
          actor.name,
        ]
      );

      const created = mapPurchaseOrderRow(ins.rows[0] as Record<string, unknown>);

      for (const poLine of poItems) {
        await client.query(
          `
          INSERT INTO purchase_order_items (
            id, purchase_order_id, inventory_item_id, ordered_qty, received_qty, unit_cost_bdt, line_total_bdt
          )
          VALUES ($1, $2, $3, $4, 0, $5, $6)
          `,
          [
            `poi-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            created.id,
            poLine.itemId,
            poLine.orderedQty,
            poLine.unitCostBDT,
            poLine.totalBDT,
          ]
        );
      }

      await pgLogAuditEvent(
        actor,
        'PURCHASE_ORDER_CREATED',
        'inventory',
        created.id,
        `Created PO ${created.poNumber} to ${supplier.name} totaling ৳ ${subtotal.toLocaleString()}`,
        ipAddress,
        client
      );

      return created;
    });
  },

  async receiveGRN(
    poId: string,
    input: {
      invoiceRefNumber?: string;
      notes?: string;
      items: Array<{
        itemId: string;
        batchNumber: string;
        expiryDate: string;
        receivedQty: number;
        condition: 'good' | 'damaged';
      }>;
    },
    actor: User,
    ipAddress: string
  ): Promise<{ po: PurchaseOrder; grn: GoodsReceivedNote }> {
    return withPgTransaction(async (client) => {
      const poRes = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [poId]);
      if (poRes.rowCount === 0) {
        const err = new Error('Purchase order not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }

      const po = mapPurchaseOrderRow(poRes.rows[0] as Record<string, unknown>);
      const poItems = [...po.items];
      const grnItems: GRNItem[] = [];
      let totalReceivedCost = 0;
      const today = new Date().toISOString().slice(0, 10);

      for (const rec of input.items) {
        const invRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [rec.itemId]);
        if (invRes.rowCount === 0) continue;

        const inv = mapInventoryRow(invRes.rows[0] as Record<string, unknown>);
        const poLine = poItems.find((line) => line.itemId === rec.itemId);
        const unitCost = poLine ? poLine.unitCostBDT : inv.unitCostBDT;

        if (rec.receivedQty > 0 && rec.condition === 'good') {
          const nextStock = inv.currentStock + rec.receivedQty;
          const nextStatus = computeInventoryStatus(nextStock, inv.reorderLevel, rec.expiryDate);
          const nextBatches: ProductBatch[] = [
            ...(inv.batches || []),
            {
              batchNumber: rec.batchNumber,
              expiryDate: rec.expiryDate,
              quantity: rec.receivedQty,
              costPriceBDT: unitCost,
              receivedDate: today,
            },
          ];

          await client.query(
            `
            UPDATE inventory_items
            SET
              current_stock = $2,
              status = $3,
              batch_number = $4,
              expiry_date = $5::date,
              batches = $6::jsonb,
              updated_at = NOW()
            WHERE id = $1
            `,
            [inv.id, nextStock, nextStatus, rec.batchNumber, rec.expiryDate || null, JSON.stringify(nextBatches)]
          );

          const adjId = `stk-adj-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          await client.query(
            `
            INSERT INTO stock_adjustments (
              id, item_id, item_name, branch_id, batch_number, adjustment_type,
              quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
            )
            VALUES ($1, $2, $3, $4, $5, 'restock', $6, $7, $8, $9, $10, NOW())
            `,
            [
              adjId,
              inv.id,
              inv.name,
              inv.branchId,
              rec.batchNumber,
              rec.receivedQty,
              nextStock,
              unitCost,
              `Goods Received Note for PO ${po.poNumber}. Supplier Invoice: ${input.invoiceRefNumber || 'N/A'}`,
              actor.name,
            ]
          );

          await client.query(
            `
            INSERT INTO product_batches (
              id, inventory_item_id, branch_id, batch_number, expiry_date,
              unit_cost_bdt, quantity_received, quantity_on_hand
            )
            VALUES ($1, $2, $3, $4, $5::date, $6, $7, $7)
            ON CONFLICT (branch_id, inventory_item_id, batch_number) DO UPDATE
            SET quantity_received = product_batches.quantity_received + EXCLUDED.quantity_received,
                quantity_on_hand = product_batches.quantity_on_hand + EXCLUDED.quantity_on_hand,
                expiry_date = COALESCE(EXCLUDED.expiry_date, product_batches.expiry_date),
                updated_at = NOW()
            `,
            [
              `bat-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
              inv.id,
              inv.branchId,
              rec.batchNumber,
              rec.expiryDate || null,
              unitCost,
              rec.receivedQty,
            ]
          );

          await client.query(
            `
            INSERT INTO stock_movements (
              id, branch_id, inventory_item_id, batch_number, movement_type,
              quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
            )
            VALUES ($1, $2, $3, $4, 'grn_receipt', $5, $6, $7, 'purchase_order', $8, $9, $10)
            `,
            [
              `smv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
              inv.branchId,
              inv.id,
              rec.batchNumber,
              rec.receivedQty,
              nextStock,
              unitCost,
              po.id,
              `GRN receipt for PO ${po.poNumber}`,
              actor.id,
            ]
          );
        }

        if (poLine) {
          poLine.receivedQty = (poLine.receivedQty || 0) + rec.receivedQty;
        }

        totalReceivedCost += rec.receivedQty * unitCost;
        grnItems.push({
          itemId: inv.id,
          itemName: inv.name,
          batchNumber: rec.batchNumber,
          expiryDate: rec.expiryDate,
          receivedQty: rec.receivedQty,
          unitCostBDT: unitCost,
          condition: rec.condition,
        });
      }

      const allFulfilled = poItems.every((it) => it.receivedQty >= it.orderedQty);
      const nextPoStatus: PurchaseOrder['status'] = allFulfilled ? 'received' : 'partially_received';

      const updPoRes = await client.query(
        `
        UPDATE purchase_orders
        SET items = $2::jsonb, status = $3
        WHERE id = $1
        RETURNING *
        `,
        [po.id, JSON.stringify(poItems), nextPoStatus]
      );

      // Increase supplier payable balance for newly received goods
      if (totalReceivedCost > 0) {
        await client.query(
          `
          UPDATE suppliers
          SET balance_due_bdt = balance_due_bdt + $2
          WHERE id = $1
          `,
          [po.supplierId, totalReceivedCost]
        );
      }

      const grnCntRes = await client.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM goods_received_notes');
      const year = new Date().getFullYear();
      const seq = String(Number(grnCntRes.rows[0]?.cnt || 0) + 1).padStart(4, '0');
      const grnNumber = `GRN-${year}-${seq}-${crypto.randomInt(10, 99)}`;
      const grnId = `grn-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

      const insGrnRes = await client.query(
        `
        INSERT INTO goods_received_notes (
          id, grn_number, po_id, po_number, supplier_id, supplier_name,
          received_date, received_by, invoice_ref_number, items, total_cost_bdt, notes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10::jsonb, $11, $12)
        RETURNING *
        `,
        [
          grnId,
          grnNumber,
          po.id,
          po.poNumber,
          po.supplierId,
          po.supplierName,
          today,
          actor.name,
          input.invoiceRefNumber || null,
          JSON.stringify(grnItems),
          totalReceivedCost,
          input.notes || null,
        ]
      );

      const updatedPo = mapPurchaseOrderRow(updPoRes.rows[0] as Record<string, unknown>);
      const grn = mapGrnRow(insGrnRes.rows[0] as Record<string, unknown>);

      await pgLogAuditEvent(
        actor,
        'GRN_RECEIVED',
        'inventory',
        grn.id,
        `Received GRN ${grn.grnNumber} for PO ${po.poNumber} from ${po.supplierName}. Total Cost: ৳ ${totalReceivedCost.toLocaleString()}`,
        ipAddress,
        client
      );

      return { po: updatedPo, grn };
    });
  },

  async recordPurchaseReturn(
    poId: string,
    input: {
      reason: string;
      items: Array<{ itemId: string; returnQty: number }>;
    },
    actor: User,
    ipAddress: string
  ): Promise<{ po: PurchaseOrder; purchaseReturn: PurchaseReturn }> {
    return withPgTransaction(async (client) => {
      const poRes = await client.query('SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE', [poId]);
      if (poRes.rowCount === 0) {
        const err = new Error('Purchase order not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const po = mapPurchaseOrderRow(poRes.rows[0] as Record<string, unknown>);
      const poItems = [...po.items];
      const returnLines: PurchaseReturn['items'] = [];
      let totalReturn = 0;

      for (const reqItem of input.items) {
        if (!reqItem.returnQty || reqItem.returnQty <= 0) continue;
        const poLine = poItems.find((l) => l.itemId === reqItem.itemId);
        if (!poLine) continue;
        if (reqItem.returnQty > poLine.receivedQty) {
          const err = new Error(
            `Cannot return ${reqItem.returnQty} of "${poLine.itemName}" — only ${poLine.receivedQty} received.`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'EXCEEDS_RECEIVED_QTY';
          throw err;
        }

        const invRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [reqItem.itemId]);
        if (invRes.rowCount === 0) continue;
        const inv = mapInventoryRow(invRes.rows[0] as Record<string, unknown>);
        if (inv.currentStock < reqItem.returnQty) {
          const err = new Error(
            `Insufficient stock on hand for "${inv.name}" (${inv.currentStock} available) to return ${reqItem.returnQty}.`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'INSUFFICIENT_STOCK';
          throw err;
        }

        const nextStock = inv.currentStock - reqItem.returnQty;
        const nextStatus = computeInventoryStatus(nextStock, inv.reorderLevel, inv.expiryDate);
        await client.query(
          'UPDATE inventory_items SET current_stock = $2, status = $3, updated_at = NOW() WHERE id = $1',
          [inv.id, nextStock, nextStatus]
        );

        const lineReturnTotal = Number((reqItem.returnQty * poLine.unitCostBDT).toFixed(2));
        totalReturn = Number((totalReturn + lineReturnTotal).toFixed(2));
        poLine.receivedQty = Math.max(0, poLine.receivedQty - reqItem.returnQty);

        returnLines.push({
          itemId: inv.id,
          itemName: inv.name,
          returnedQty: reqItem.returnQty,
          unitCostBDT: poLine.unitCostBDT,
          totalBDT: lineReturnTotal,
        });

        await client.query(
          `
          INSERT INTO stock_adjustments (
            id, item_id, item_name, branch_id, batch_number, adjustment_type,
            quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
          )
          VALUES ($1, $2, $3, $4, $5, 'audit_correction', $6, $7, $8, $9, $10, NOW())
          `,
          [
            `stk-ret-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
            inv.id,
            inv.name,
            inv.branchId,
            inv.batchNumber || '',
            -reqItem.returnQty,
            nextStock,
            poLine.unitCostBDT,
            `Purchase Return (${po.poNumber}): ${input.reason}`,
            actor.name,
          ]
        );

        await client.query(
          `
          INSERT INTO stock_movements (
            id, branch_id, inventory_item_id, batch_number, movement_type,
            quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
          )
          VALUES ($1, $2, $3, $4, 'purchase_return', $5, $6, $7, 'purchase_order', $8, $9, $10)
          `,
          [
            `smv-ret-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            inv.branchId,
            inv.id,
            inv.batchNumber || null,
            -reqItem.returnQty,
            nextStock,
            poLine.unitCostBDT,
            po.id,
            `Purchase Return (${po.poNumber}): ${input.reason}`,
            actor.id,
          ]
        );
      }

      if (returnLines.length === 0) {
        const err = new Error('No valid items specified for return') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      const nextDue = Math.max(0, Number(((po.dueBDT ?? po.totalBDT) - totalReturn).toFixed(2)));
      const nextTotal = Math.max(0, Number((po.totalBDT - totalReturn).toFixed(2)));
      const nextPayStatus: PurchaseOrder['paymentStatus'] =
        nextDue <= 0.01 ? 'paid' : (po.paidBDT || 0) > 0 ? 'partial' : 'unpaid';

      const updPo = await client.query(
        `
        UPDATE purchase_orders
        SET items = $2::jsonb, total_bdt = $3, due_bdt = $4, payment_status = $5
        WHERE id = $1
        RETURNING *
        `,
        [po.id, JSON.stringify(poItems), nextTotal, nextDue, nextPayStatus]
      );

      await client.query(
        'UPDATE suppliers SET balance_due_bdt = GREATEST(0, balance_due_bdt - $2) WHERE id = $1',
        [po.supplierId, totalReturn]
      );

      const retId = `pret-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const retNum = `PRET-${new Date().getFullYear()}-${crypto.randomInt(1000, 9999)}`;
      const branch = await pgRequireBranch(actor.branchId, client);

      const insRet = await client.query(
        `
        INSERT INTO purchase_returns (
          id, return_number, purchase_order_id, supplier_id, branch_id,
          items, total_return_bdt, reason, returned_by_name
        )
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
        RETURNING *
        `,
        [retId, retNum, po.id, po.supplierId, branch.id, JSON.stringify(returnLines), totalReturn, input.reason.trim(), actor.name]
      );

      await pgLogAuditEvent(
        actor,
        'PURCHASE_RETURN_RECORDED',
        'inventory',
        po.id,
        `Returned ৳ ${totalReturn.toLocaleString()} of stock on PO ${po.poNumber} to ${po.supplierName} (${retNum})`,
        ipAddress,
        client
      );

      const rr = insRet.rows[0];
      return {
        po: mapPurchaseOrderRow(updPo.rows[0] as Record<string, unknown>),
        purchaseReturn: {
          id: String(rr.id),
          returnNumber: String(rr.return_number),
          purchaseOrderId: String(rr.purchase_order_id),
          supplierId: String(rr.supplier_id),
          branchId: rr.branch_id ? String(rr.branch_id) : undefined,
          items: returnLines,
          totalReturnBDT: toNumber(rr.total_return_bdt),
          reason: String(rr.reason),
          returnedByName: String(rr.returned_by_name),
          createdAt: toIsoString(rr.created_at),
        },
      };
    });
  },
};
