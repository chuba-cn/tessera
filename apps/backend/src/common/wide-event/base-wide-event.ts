import { ClsService } from 'nestjs-cls';

export function buildBaseWideEvent(cls: ClsService, req: { method: string; path: string }) {
  return {
    schemaVersion: 1,
    requestId: cls.getId(),
    timestamp: new Date().toISOString(),
    method: req.method,
    path: req.path,
    service: 'tessera-backend',
  };
}
