import { z } from 'zod';

export const ModelConfigSchema = z.object({
  provider: z.string(),
  model: z.string(),
});

export type ModelConfig = z.infer<typeof ModelConfigSchema>;
