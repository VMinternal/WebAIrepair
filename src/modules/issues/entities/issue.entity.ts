import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  ManyToOne,
  ManyToMany,
  JoinColumn,
  JoinTable,
  BeforeInsert,
  BeforeUpdate,
  DeleteDateColumn,
} from 'typeorm';
import { Symptom } from 'src/modules/symptoms/entities/symptom.entity';
import { Device } from 'src/modules/devices/entities/device.entity';
import { Part } from 'src/modules/parts/entities/part.entity';


@Entity('issues')
export class Issue {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'varchar', length: 200, nullable: true })
  slug: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({ type: 'text', nullable: true })
  causes: string;

  @Column({ type: 'text', nullable: true })
  solutions: string;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy: string;


  @Column({ type: 'uuid', name: 'device_id', nullable: true })
  deviceId: string;

  @ManyToOne(() => Device, (device) => device.issues, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'device_id' })
  device: Device;

  // 🚀 Vector Embedding (E5 model - 768 dimensions)
  @Column({
    type: 'vector',
    dimension: 768,
    nullable: true,
  } as any)
  embedding: number[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updatedAt: Date;

  @DeleteDateColumn() // TypeORM will automatically handle soft deletes.
  deletedAt?: Date;


  @OneToMany(() => Symptom, (symptom) => symptom.issue, {
  cascade: true, 
  onDelete: 'CASCADE', 
  })
  symptoms: Symptom[];

  // N-N relationship with replacement parts (Issue_parts intermediate table)
  @ManyToMany(() => Part, (part) => part.issues, { cascade: true })
  @JoinTable({
    name: 'issue_parts',
    joinColumn: { name: 'issue_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'part_id', referencedColumnName: 'id' },
  })
  parts: Part[];

  // Automatically generate a slug before saving if one doesn't already exist.
  @BeforeInsert()
  @BeforeUpdate()
  generateSlug() {
    if (this.title && !this.slug) {
      this.slug = this.title
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/([^0-9a-z-\s])/g, '')
        .replace(/(\s+)/g, '-')
        .replace(/^-+|-+$/g, '');
    }
  }
}