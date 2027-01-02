/** While the Wall is on (`behavior.wall`), what was a workspace is called a
 *  project. For Plyloft's own words only, never for a name inside them. */
export const projectWords = (text: string, wall: boolean): string => (wall ? text.replace(/workspace/g, "project").replace(/Workspace/g, "Project") : text);
