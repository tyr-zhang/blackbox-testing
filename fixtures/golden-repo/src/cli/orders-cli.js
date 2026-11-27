#!/usr/bin/env node
import { program } from 'commander';

program
  .command('orders-rebuild')
  .description('Rebuild the order projection')
  .action(() => {});

program.parse(process.argv);
