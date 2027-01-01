import { z } from "zod";

export const monsterAttributeSchema = z.enum([
  "dark",
  "light",
  "earth",
  "water",
  "fire",
  "wind",
  "divine",
]);

export type MonsterAttribute = z.infer<typeof monsterAttributeSchema>;
