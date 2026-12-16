import {createContext} from "react";
import type {PracticeRun} from "./model";
export const TrialContext=createContext<PracticeRun|undefined>(undefined);
