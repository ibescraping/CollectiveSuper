export type RoadmapStatus = 
  | 'backlog' 
  | 'planned' 
  | 'in_progress' 
  | 'in_review' 
  | 'completed';

export type RoadmapPriority = 'critical' | 'high' | 'medium' | 'low';

export type RoadmapCategory = 
  | 'Security & Auth' 
  | 'Data Platform' 
  | 'Infrastructure' 
  | 'Distributed Systems' 
  | 'Observability' 
  | 'Developer Platform';

export interface DeliverableItem {
  id: string;
  text: string;
  done: boolean;
}

export interface RoadmapItem {
  id: string;
  title: string;
  phaseNumber: number;
  phaseTitle: string;
  quarter: string;
  status: RoadmapStatus;
  priority: RoadmapPriority;
  category: RoadmapCategory;
  owner: string;
  completion: number; // 0 to 100
  specs: string[];
  deliverables: DeliverableItem[];
  dependencies: string[]; // List of other item IDs
  updatedAt?: string;
}

export type ViewMode = 'timeline' | 'kanban' | 'milestones' | 'dependencies' | 'markdown';
