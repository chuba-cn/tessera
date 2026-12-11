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

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthCheckService,
          // Real HealthCheckService.check() invokes every indicator function it's given -
          // mocking it to just echo the array back (instead of returning a canned {status: 'ok'})
          // is what lets this test prove the controller actually wires pingCheck in, not just
          // that it returns whatever the mock was told to return.
          useValue: {
            check: jest.fn((indicators: Array<() => Promise<unknown>>) =>
              Promise.all(indicators.map((fn) => fn())),
            ),
          },
        },
        { provide: PrismaHealthIndicator, useValue: { pingCheck: jest.fn() } },
        { provide: PrismaService, useValue: {} },
        { provide: getLoggerToken(HealthController.name), useValue: { info: jest.fn() } },
        { provide: WideEventService, useValue: { enrich: jest.fn(), get: jest.fn(() => ({})) } },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    prismaIndicator = module.get<PrismaHealthIndicator>(PrismaHealthIndicator);
    prisma = module.get<PrismaService>(PrismaService);
  });

  it('is defined', () => {
    expect(controller).toBeDefined();
  });

  it('checks the database via PrismaHealthIndicator.pingCheck, not an empty indicator list', async () => {
    await controller.check({ compact: false });

    // Asserting on the pingCheck call itself, not just the return value HealthCheckService hands
    // back - a test that only checked the return value would still pass if check() were changed
    // to this.health.check([]), since the mock's canned response doesn't depend on what indicator
    // functions were actually passed in.
    expect(prismaIndicator.pingCheck).toHaveBeenCalledWith('database', prisma, { timeout: 5000 });
  });
});
