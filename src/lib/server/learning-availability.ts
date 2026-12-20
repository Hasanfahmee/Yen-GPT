import { and, desc, eq, inArray } from "drizzle-orm";
import { cache } from "react";

import { db, schema } from "@/lib/db";
import { parseReadingConfig } from "@/lib/server/courses";

export type LearningAvailability = {
  hasCourses: boolean;
  readingCourse: { id: string; title: string } | null;
  readingReady: boolean;
  readingCourses: Array<{ id: string; title: string; ready: boolean }>;
};

// Reused by the shell and pages within a render. A reading link is actionable
// only with a committed, ready text and at least one enabled question.
export const getLearningAvailability = cache(
  async (userId: string): Promise<LearningAvailability> => {
    const enrolled = await db
      .select({
        id: schema.courses.id,
        title: schema.courses.title,
        reading: schema.courses.reading,
      })
      .from(schema.courseMembers)
      .innerJoin(
        schema.courses,
        eq(schema.courses.id, schema.courseMembers.courseId),
      )
      .where(
        and(
          eq(schema.courseMembers.userId, userId),
          eq(schema.courses.status, "active"),
        ),
      )
      .orderBy(desc(schema.courses.updatedAt));

    const readingCourses = enrolled.filter(
      (course) => parseReadingConfig(course.reading).enabled,
    );
    if (readingCourses.length === 0) {
      return {
        hasCourses: enrolled.length > 0,
        readingCourse: null,
        readingReady: false,
        readingCourses: [],
      };
    }

    const available = await db
      .selectDistinct({ courseId: schema.courseMaterials.courseId })
      .from(schema.courseMaterials)
      .innerJoin(
        schema.readingQuestions,
        eq(schema.readingQuestions.materialId, schema.courseMaterials.id),
      )
      .where(
        and(
          inArray(
            schema.courseMaterials.courseId,
            readingCourses.map((course) => course.id),
          ),
          eq(schema.courseMaterials.kind, "reading"),
          eq(schema.courseMaterials.uploadState, "committed"),
          eq(schema.courseMaterials.status, "ready"),
          eq(schema.readingQuestions.enabled, true),
        ),
      );
    const availableIds = new Set(available.map((row) => row.courseId));
    const readyCourse = readingCourses.find((course) =>
      availableIds.has(course.id),
    );
    const readingCourse = readyCourse ?? readingCourses[0];

    return {
      hasCourses: true,
      readingCourse: { id: readingCourse.id, title: readingCourse.title },
      readingReady: readyCourse !== undefined,
      readingCourses: readingCourses.map((course) => ({
        id: course.id,
        title: course.title,
        ready: availableIds.has(course.id),
      })),
    };
  },
);
