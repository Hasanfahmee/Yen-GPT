const intercepted = async () => {
  throw new Error("Unexpected course write in isolated fixture");
};
export const deleteCourseAction = intercepted;
export const regenerateJoinCodeAction = intercepted;
export const setCourseStatusAction = intercepted;
export const setRestrictedAction = intercepted;
export const updateDetailsAction = intercepted;
export const updateGuidanceAction = intercepted;
export const addInvitesAction = intercepted;
export const removeInstructorAction = intercepted;
export const removeInviteAction = intercepted;
export const removeStudentAction = intercepted;
export const setMemberRoleAction = intercepted;
export const addReadingQuestionAction = intercepted;
export const deleteReadingQuestionAction = intercepted;
export const updateReadingAction = intercepted;
export const updateReadingQuestionAction = intercepted;
