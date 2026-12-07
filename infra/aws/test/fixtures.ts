// SPDX-License-Identifier: Apache-2.0
import { parseInfraConfig } from '../src/types';

/** Placeholder account values shared by the template tests; nothing here is deployable. */
export const baseConfigInput = {
  account: '000000000000',
  region: 'us-west-2',
  availabilityZones: ['us-west-2a', 'us-west-2b'],
  stackName: 'SmartHospitalTest',
  environment: 'test',
  adminEmail: 'admin@example.com',
  hostedZoneId: 'Z00000000000000000000',
  hostedZoneName: 'example.com',
  appSubdomain: 'app',
  apiSubdomain: 'api',
  certificateArn: 'arn:aws:acm:us-west-2:000000000000:certificate/00000000-0000-0000-0000-000000000000',
  desiredCount: 1,
};

export const config = parseInfraConfig(baseConfigInput);
