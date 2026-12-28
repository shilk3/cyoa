import { Story } from 'inkjs';

export interface Passage {
  text: string;
  tags: string[];
  /** The story section (ink knot) the text came from, for reading progress. */
  section?: string;
}

export interface Choice {
  index: number;
  text: string;
  tags: string[];
  /** Identifies the choice in the story (the same on every read-through), for "chosen before". */
  key?: string;
}

export class StoryEngine {
  private story: Story;

  constructor(storyJson: string) {
    this.story = new Story(storyJson);
  }

  get globalTags(): string[] {
    return this.story.globalTags ?? [];
  }

  /** Runs the story until the next choice point (or the end). */
  continue(): Passage[] {
    const out: Passage[] = [];
    while (this.story.canContinue) {
      const text = this.story.Continue() ?? '';
      const ptr = this.story.state.previousPointer;
      const path = ptr && !ptr.isNull ? ptr.path?.toString() : undefined;
      out.push({ text: text.replace(/\n$/, ''), tags: this.story.currentTags ?? [], section: path?.split('.')[0] });
    }
    return out;
  }

  /** The story's sections (ink knots): the "pages" that reading progress counts. */
  get sections(): string[] {
    return [...this.story.mainContentContainer.namedContent.keys()].filter((k) => /^[A-Za-z_]\w*$/.test(k));
  }

  get choices(): Choice[] {
    return this.story.currentChoices.map((c) => ({ index: c.index, text: c.text, tags: c.tags ?? [], key: c.pathStringOnChoice || undefined }));
  }

  choose(index: number): void {
    this.story.ChooseChoiceIndex(index);
  }

  get ended(): boolean {
    return !this.story.canContinue && this.story.currentChoices.length === 0;
  }

  saveState(): string {
    return this.story.state.ToJson();
  }

  loadState(json: string): void {
    this.story.state.LoadJson(json);
  }

  reset(): void {
    this.story.ResetState();
  }

  /**
   * Fixes the random seed and sets global variables. Call straight after reset(), before
   * continue(): with the same seed and choices, every device produces the same story.
   * Variables the story doesn't declare are ignored.
   */
  configure({ seed, vars }: { seed?: number; vars?: Record<string, string | number | boolean> }): void {
    if (seed !== undefined) {
      this.story.state.storySeed = seed;
      this.story.state.previousRandom = 0;
    }
    const vs = this.story.variablesState;
    for (const [name, value] of Object.entries(vars ?? {})) {
      if (vs.GlobalVariableExistsWithName(name)) vs.$(name, value);
    }
  }

  get variables(): Record<string, unknown> {
    const vs = this.story.variablesState;
    const out: Record<string, unknown> = {};
    // variablesState is a Proxy whose own keys are the global variable names.
    for (const name of Object.keys(vs)) {
      out[name] = vs.$(name);
    }
    return out;
  }
}
