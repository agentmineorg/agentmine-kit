import {
  resolveOptimalColabGpu,
  buildInVmDeadmanPython,
  COLAB_CU_PER_HOUR,
} from '../src/index.mjs';

const gpu = resolveOptimalColabGpu({ task: 'video_upscale' });
const deadman = buildInVmDeadmanPython({ maxRuntimeSec: 600 });

console.log({
  selectedGpu: gpu,
  t4CostUnitsPerHour: COLAB_CU_PER_HOUR.T4,
  includesUnassignGuard: deadman.includes('runtime.unassign'),
});
