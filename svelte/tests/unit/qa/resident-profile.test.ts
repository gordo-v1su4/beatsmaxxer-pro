import {expect,test} from 'vitest';
import {qaPreparationProfile} from '$lib/qa/loadQaMedia';
test('QA profiles are explicit and cannot silently change capacity after failure',()=>{
  expect(qaPreparationProfile({})).toBeNull();
  expect(qaPreparationProfile({preparation:{preloadHeight:720,budgetGiB:20}})).toEqual({preloadHeight:720,budgetGiB:20});
  expect(()=>qaPreparationProfile({preparation:{preloadHeight:720,budgetGiB:999}})).toThrow('Invalid QA');
});
