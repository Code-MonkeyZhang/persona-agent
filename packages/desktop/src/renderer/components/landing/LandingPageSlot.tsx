/**
 * @file src/renderer/components/landing/LandingPageSlot.tsx
 * @description 启动引导右区当前步骤对应的页面，按步骤把状态与动作分发给五个页面
 * 状态与分发都来自外壳的 reducer，这里不持有任何状态
 */

import type { Dispatch } from 'react';
import type {
  InitialAgentTemplate,
  ProviderStatus,
  VoiceOption,
} from '@persona/shared';
import type { LandingCharacter } from '../../lib/landing';
import { LandingHighlightsPage } from './LandingHighlightsPage';
import { LandingIdentityPage } from './LandingIdentityPage';
import { LandingModelPage } from './LandingModelPage';
import { LandingOpenPage } from './LandingOpenPage';
import type { LandingAction, LandingState } from './landingReducer';
import { LandingVoiceProviderPage } from './LandingVoiceProviderPage';

interface LandingPageSlotProps {
  state: LandingState;
  dispatch: Dispatch<LandingAction>;
  characters: LandingCharacter[];
  /** 当前主角，身份页的草稿按它的模板取 */
  character: LandingCharacter;
  onSelectCharacter: (template: InitialAgentTemplate) => void;
  providers: ProviderStatus[];
  replay: boolean;
  voices: VoiceOption[];
  onVerifyKey: () => void;
  onOpenProvider: (providerId: string) => void;
  onVerifyVoiceKey: () => void;
}

export function LandingPageSlot({
  state,
  dispatch,
  characters,
  character,
  onSelectCharacter,
  providers,
  replay,
  voices,
  onVerifyKey,
  onOpenProvider,
  onVerifyVoiceKey,
}: LandingPageSlotProps) {
  switch (state.step) {
    case 'open':
      return (
        <LandingOpenPage
          characters={characters}
          selected={character.template}
          onSelect={onSelectCharacter}
        />
      );
    case 'model':
      return (
        <LandingModelPage
          state={state}
          dispatch={dispatch}
          providers={providers}
          replay={replay}
          onVerify={() => void onVerifyKey()}
          onOpenProvider={onOpenProvider}
        />
      );
    case 'voice':
      return (
        <LandingVoiceProviderPage
          state={state}
          dispatch={dispatch}
          voices={voices}
          onVerify={() => void onVerifyVoiceKey()}
        />
      );
    case 'identity':
      return (
        <LandingIdentityPage
          character={character}
          draft={state.drafts[character.template]}
          voices={voices}
          onPatch={(patch) => {
            if (character.profile) {
              dispatch({
                type: 'patchDraft',
                template: character.template,
                patch,
                baseline: character.profile,
              });
            }
          }}
        />
      );
    case 'highlights':
      return <LandingHighlightsPage />;
  }
}
