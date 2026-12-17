import { applyComponentFindingReplacement } from './corporateComponentAction';
import { applyStyleBindingAction } from './styleBindingAction';
import { applyVariableBindingAction } from './variableBindingAction';
import { FindingActionRegistry } from '../remediation/findingActionRegistry';
import { isComponentFindingAction } from '../remediation/types';

export type VerifiedComponentSwap={rootId:string;targetKey:string;descendantIds:ReadonlySet<string>;restored?:true;beforeUndoDescendantIds?:ReadonlySet<string>};
export type ComponentSwapPropertyDiagnostic={name:string;type:ComponentPropertyType;reason:'ambiguous-property'|'missing-property'|'binding-changed'|'value-changed'};
export type ComponentSwapDiagnostic={reason:string;nodeId:string;fields:string[];callsite:string;properties?:ComponentSwapPropertyDiagnostic[]};
export type ComponentSwapFailure=ComponentSwapDiagnostic&{stage:string;outcome:'blocked'|'restored'|'not-applied'|'unverified'};
export type MutationControl={
  assertCurrent():void;
  beforeWrite():void;
  canUndoComponentSwap?():boolean;
  verifyBeforeWrite?():Promise<void>;
  recordComponentSwap?(swap:VerifiedComponentSwap):void;
  startComponentSwapPhase?(stage:string):(outcome:'success'|'error')=>void;
  recordComponentSwapFailure?(failure:ComponentSwapFailure,rollback?:ComponentSwapDiagnostic):void;
  recordComponentSwapCheck?(event:'component-swap-bindings'|'component-swap-selection'|'component-swap-properties', details:{
    stage:string;nodeId:string;outcome?:string;fields?:string[];pageId?:string;nodeIds?:string[];total?:number;properties?:ComponentSwapPropertyDiagnostic[];
  }):void;
};

export interface FindingActionDependencies {
  registry: FindingActionRegistry;
  rerunAudit(fallbackSelection: SceneNode[]): Promise<void>;
  notify(message: string): void;
  mutation?:MutationControl;
}

export async function executeFindingAction(
  actionId: string,
  dependencies: FindingActionDependencies,
): Promise<void> {
  dependencies.mutation?.assertCurrent();
  const action = dependencies.registry.get(actionId);
  if (!action) {
    dependencies.notify('Действие устарело. Запустите проверку ещё раз.');
    return;
  }
  if (!dependencies.registry.claim(actionId)) {
    dependencies.notify('Действие уже выполняется.');
    return;
  }

  try {
    if (isComponentFindingAction(action)) {
      const result = await applyComponentFindingReplacement({
        nodeId: action.nodeId,
        expectedComponentKey: action.expectedComponentKey,
        targetComponentKey: action.targetComponentKey,
        mutation:dependencies.mutation,
      });
      dependencies.mutation?.assertCurrent();
      if (!result.ok) {
        dependencies.notify(result.message);
        return;
      }

      dependencies.notify(
        action.kind === 'apply-library-update'
          ? 'Обновление компонента применено.'
          : 'Компонент заменён.',
      );
      await dependencies.rerunAudit([result.node]);
      return;
    }

    const runtimeNode = dependencies.registry.getRuntimeNode(actionId);
    const result =
      action.kind === 'bind-variable'
        ? await applyVariableBindingAction(action, runtimeNode,dependencies.mutation)
        : await applyStyleBindingAction(action, runtimeNode,dependencies.mutation);
    dependencies.mutation?.assertCurrent();
    if (!result.ok) {
      dependencies.notify(result.message);
      return;
    }

    dependencies.notify(
      action.kind === 'bind-variable'
        ? 'Библиотечный токен привязан.'
        : 'Библиотечный стиль применён.',
    );
    await dependencies.rerunAudit([result.node]);
  } finally {
    dependencies.registry.release(actionId);
  }
}
