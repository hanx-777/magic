import type { Action, Scene, SlideContent } from '@openmaic/dsl';
import type { WidgetConfig, WidgetType } from '@/lib/types/widgets';

/**
 * An Ultra Interaction scene: the whole scene IS one widget, not a slide
 * with a widget embedded in it. Mirrors OpenMAIC's original
 * `lib/types/stage.ts` `InteractiveContent` shape — `@openmaic/dsl`'s
 * `SceneContent` deliberately only owns `slide`/`quiz` (see stage.ts), so
 * app-specific content kinds like this one are defined at the app layer and
 * fed into `Scene`'s `TContent` parameter.
 */
export interface InteractiveContent {
  type: 'interactive';
  /** Self-contained HTML the LLM generated for this widget. */
  html: string;
  widgetType: WidgetType;
  widgetConfig?: WidgetConfig;
}

export type LectureSceneContent = SlideContent | InteractiveContent;

export type LectureScene = Scene<Action, LectureSceneContent>;
