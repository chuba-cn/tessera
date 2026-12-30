import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import {
  type AuthenticatedRequest,
  type AuthSession,
  CurrentSession,
  OrgMemberGuard,
  RequireOrgRoles,
  SessionGuard,
} from '../auth';
import { apischema, envelopeApiSchema, problemDetailsResponse } from '../common/openapi/schema-ref';
import { ValibotValidationPipe } from '../common/pipes/valibot-validation.pipe';
import { QuestionsService } from './questions.service';
import {
  type CreateQuestionOutput,
  CreateQuestionSchema,
  type ListQuestionsQueryOutput,
  ListQuestionsQuerySchema,
  NumericPreviewResponseSchema,
  OrgIdParamSchema,
  type PreviewNumericOutput,
  PreviewNumericSchema,
  QuestionDetailResponseSchema,
  QuestionIdParamSchema,
  QuestionListResponseSchema,
  QuestionVersionResponseSchema,
  type ReviewQuestionOutput,
  ReviewQuestionSchema,
  type UpdateQuestionVersionOutput,
  UpdateQuestionVersionSchema,
  VersionNumberParamSchema,
} from './schemas';

@ApiTags('questions')
@ApiUnauthorizedResponse(problemDetailsResponse('Authentication required'))
@ApiForbiddenResponse(problemDetailsResponse('Missing organization membership or required role'))
@UseGuards(SessionGuard, OrgMemberGuard)
@Controller('orgs/:orgId/questions')
export class QuestionsController {
  constructor(private readonly questions: QuestionsService) {}

  @Post()
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter')
  @ApiBody({
    schema: apischema(CreateQuestionSchema) as unknown as SchemaObject,
  })
  @ApiCreatedResponse({
    description: 'Created question (version 1) with optional rubric',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiConflictResponse(problemDetailsResponse('Duplicate slug or externalId within organization'))
  create(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Body(new ValibotValidationPipe(CreateQuestionSchema))
    body: CreateQuestionOutput,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.create(orgId, body, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Get()
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'coordinator', 'reviewer')
  @ApiQuery({
    name: 'includeCurated',
    required: false,
    schema: { type: 'boolean', default: true },
  })
  @ApiQuery({ name: 'modality', required: false, type: String })
  @ApiQuery({ name: 'domain', required: false, type: String })
  @ApiQuery({ name: 'difficulty', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, type: String })
  @ApiQuery({ name: 'tag', required: false, type: String })
  @ApiQuery({
    name: 'cursor',
    required: false,
    schema: { type: 'string', format: 'uuid' },
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100 },
  })
  @ApiOkResponse({
    description: 'Paginated list of org-owned and (optionally) Tessera curated questions',
    schema: envelopeApiSchema(QuestionListResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Invalid query parameters'))
  list(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Query(new ValibotValidationPipe(ListQuestionsQuerySchema))
    query: ListQuestionsQueryOutput,
  ) {
    return this.questions.list(orgId, query);
  }

  @Get(':questionId')
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'reviewer')
  @ApiOkResponse({
    description: 'Question detail including latest immutable QuestionVersion and Rubric',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  getDetail(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
  ) {
    return this.questions.getDetail(orgId, questionId);
  }

  @Get(':questionId/versions/:versionNumber')
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'reviewer')
  @ApiOkResponse({
    description: 'Specific historical immutable QuestionVersion and its Rubric',
    schema: envelopeApiSchema(QuestionVersionResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Question or version not found'))
  getVersion(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @Param('versionNumber', new ValibotValidationPipe(VersionNumberParamSchema))
    versionNumber: number,
  ) {
    return this.questions.getVersion(orgId, questionId, versionNumber);
  }

  @Put(':questionId')
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter')
  @ApiBody({
    schema: apischema(UpdateQuestionVersionSchema) as unknown as SchemaObject,
  })
  @ApiOkResponse({
    description: 'Copy-on-Write edit: minted versionNumber + 1 without mutating prior versions',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Validation failed'))
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  @ApiConflictResponse(problemDetailsResponse('Retired questions cannot be edited'))
  createNextVersion(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @Body(new ValibotValidationPipe(UpdateQuestionVersionSchema))
    body: UpdateQuestionVersionOutput,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.createNextVersion(orgId, questionId, body, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Post(':questionId/versions/:versionNumber/reviews')
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'reviewer')
  @ApiBody({
    schema: apischema(ReviewQuestionSchema) as unknown as SchemaObject,
  })
  @ApiCreatedResponse({
    description: 'Recorded an append-only human review and updated the question quality level',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Missing notes or contradictory approval'))
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  @ApiConflictResponse(
    problemDetailsResponse('Reviewer wrote this version, or it is no longer the current version'),
  )
  review(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @Param('versionNumber', new ValibotValidationPipe(VersionNumberParamSchema))
    versionNumber: number,
    @Body(new ValibotValidationPipe(ReviewQuestionSchema))
    body: ReviewQuestionOutput,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.review(orgId, questionId, versionNumber, body, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Post(':questionId/clone')
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter')
  @ApiCreatedResponse({
    description: 'Cloned curated or org question into caller organization as editable DRAFT v1',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Source question not found'))
  clone(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.cloneToOrg(orgId, questionId, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Post(':questionId/publish')
  @HttpCode(HttpStatus.OK)
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter')
  @ApiOkResponse({
    description: 'Published question',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  @ApiConflictResponse(problemDetailsResponse('Retired questions cannot be re-published'))
  publish(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.publish(orgId, questionId, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Post(':questionId/retire')
  @HttpCode(HttpStatus.OK)
  @RequireOrgRoles('owner', 'admin', 'hiring_manager')
  @ApiOkResponse({
    description: 'Soft-retired question (historical versions remain intact)',
    schema: envelopeApiSchema(QuestionDetailResponseSchema),
  })
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  retire(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @CurrentSession() session: AuthSession,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.questions.retire(orgId, questionId, {
      userId: session.user.id,
      role: req.orgMembership?.role ?? 'unknown',
    });
  }

  @Post(':questionId/preview-numeric')
  @HttpCode(HttpStatus.OK)
  @RequireOrgRoles('owner', 'admin', 'hiring_manager', 'recruiter', 'reviewer')
  @ApiBody({
    schema: apischema(PreviewNumericSchema) as unknown as SchemaObject,
  })
  @ApiOkResponse({
    description: 'Deterministic rendered preview and expected answer for a NUMERIC_PARAM question',
    schema: envelopeApiSchema(NumericPreviewResponseSchema),
  })
  @ApiBadRequestResponse(problemDetailsResponse('Question is not NUMERIC_PARAM or invalid seed'))
  @ApiNotFoundResponse(problemDetailsResponse('Question not found'))
  previewNumeric(
    @Param('orgId', new ValibotValidationPipe(OrgIdParamSchema)) orgId: string,
    @Param('questionId', new ValibotValidationPipe(QuestionIdParamSchema))
    questionId: string,
    @Body(new ValibotValidationPipe(PreviewNumericSchema))
    body: PreviewNumericOutput,
  ) {
    return this.questions.previewNumeric(orgId, questionId, body.seed);
  }
}
