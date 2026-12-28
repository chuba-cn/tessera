import { HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { Test, TestingModule } from '@nestjs/testing';
import { getLoggerToken } from 'nestjs-pino';
import { WideEventService } from '../common/wide-event/wide-event.service';
import { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  let controller: HealthController;
  let prismaIndicator: PrismaHealthIndicator;
  let prisma: PrismaService;
  let wideEvent: { enrich: jest.Mock; get: jest.Mock };

  beforeEach(async () => {
    wideEvent = { enrich: jest.fn(), get: jest.fn(() => ({})) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthCheckService,
          useValue: {
            check: jest.fn((indicators: Array<() => Promise<unknown>>) =>
              Promise.all(indicators.map((fn) => fn())),
            ),
          },
        },
        { provide: PrismaHealthIndicator, useValue: { pingCheck: jest.fn() } },
        { provide: PrismaService, useValue: {} },
        { provide: getLoggerToken(HealthController.name), useValue: { info: jest.fn() } },
        { provide: WideEventService, useValue: wideEvent },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    prismaIndicator = module.get<PrismaHealthIndicator>(PrismaHealthIndicator);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it('is defined', () => {
    expect(controller).toBeDefined();
  });

  it('returns { status: ok } from live() without touching Postgres', () => {
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(prismaIndicator.pingCheck).not.toHaveBeenCalled();
    expect(wideEvent.enrich).toHaveBeenCalledWith({ checkType: 'liveness' });
  });

  it('checks the database via PrismaHealthIndicator.pingCheck, not an empty indicator list', async () => {
    await controller.check({ compact: false });

    expect(wideEvent.enrich).toHaveBeenCalledWith({ checkType: 'readiness' });
    expect(prismaIndicator.pingCheck).toHaveBeenCalledWith('database', prisma, { timeout: 5000 });
  });
});
