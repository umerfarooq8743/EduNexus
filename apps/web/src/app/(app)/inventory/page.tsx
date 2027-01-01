'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { PageHeader } from '@/components/page-header';
import { AssetsTab } from '@/features/inventory/assets';
import { DepreciationTab } from '@/features/inventory/depreciation';
import { OrdersTab } from '@/features/inventory/orders';
import { StockTab, SuppliersTab } from '@/features/inventory/stock';

export default function InventoryPage() {
  return (
    <>
      <PageHeader title="Inventory" description="Store room, purchases, suppliers and assets." />
      <Tabs defaultValue="stock">
        <TabsList>
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="orders">Purchases</TabsTrigger>
          <TabsTrigger value="suppliers">Suppliers</TabsTrigger>
          <TabsTrigger value="assets">Assets</TabsTrigger>
          <TabsTrigger value="depreciation">Depreciation</TabsTrigger>
        </TabsList>
        <TabsContent value="stock">
          <StockTab />
        </TabsContent>
        <TabsContent value="orders">
          <OrdersTab />
        </TabsContent>
        <TabsContent value="suppliers">
          <SuppliersTab />
        </TabsContent>
        <TabsContent value="assets">
          <AssetsTab />
        </TabsContent>
        <TabsContent value="depreciation">
          <DepreciationTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
