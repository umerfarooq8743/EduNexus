'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@school/ui/display';
import { PageHeader } from '@/components/page-header';
import { RoutesTab, VehiclesTab } from '@/features/transport/routes';
import { BillingTab, SeatsTab } from '@/features/transport/seats';

export default function TransportPage() {
  return (
    <>
      <PageHeader title="Transport" description="Vehicles, routes, stops and the students who use them." />
      <Tabs defaultValue="seats">
        <TabsList>
          <TabsTrigger value="seats">Students</TabsTrigger>
          <TabsTrigger value="routes">Routes</TabsTrigger>
          <TabsTrigger value="vehicles">Vehicles</TabsTrigger>
          <TabsTrigger value="billing">Billing</TabsTrigger>
        </TabsList>
        <TabsContent value="seats">
          <SeatsTab />
        </TabsContent>
        <TabsContent value="routes">
          <RoutesTab />
        </TabsContent>
        <TabsContent value="vehicles">
          <VehiclesTab />
        </TabsContent>
        <TabsContent value="billing">
          <BillingTab />
        </TabsContent>
      </Tabs>
    </>
  );
}
