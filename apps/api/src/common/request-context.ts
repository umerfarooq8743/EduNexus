import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContextData {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
  actorUserId?: string;
  actorName?: string;
  organizationId?: string | null;
}

const storage = new AsyncLocalStorage<RequestContextData>();

/** Per-request metadata available anywhere in the call chain (audit, logging). */
export const RequestContext = {
  run<T>(data: RequestContextData, fn: () => T): T {
    return storage.run(data, fn);
  },
  get(): RequestContextData | undefined {
    return storage.getStore();
  },
  setActor(actor: { userId: string; name: string; organizationId: string | null }): void {
    const store = storage.getStore();
    if (!store) return;
    store.actorUserId = actor.userId;
    store.actorName = actor.name;
    store.organizationId = actor.organizationId;
  },
};
